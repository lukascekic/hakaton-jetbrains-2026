// The revive as the phones see it (ugovor, section 6), without the DOM: the
// fallen player's side (open, wait, continue) and the recruit's side (claim,
// report 900 steps). index.ts draws; this file decides. Everything it needs
// from the outside comes in Deps, so tests run it with a fake server and clock.
import type { RoundConfig, RoundDescriptor } from '@hakaton/contract';
import type { Input } from '@hakaton/sim';
import { removeFrozen, saveFrozen, type FrozenRun, type KeyValue } from './frozen';

export interface Reply { status: number; json: unknown }

export interface Deps {
  /** One request to our server; throws on a network error or a reply without our header. */
  call: (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<Reply>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  store: KeyValue;
  uuid: () => string;
  /** Every change the screen should show. */
  show: (view: FallView) => void;
  /** Resolves when the player taps "Finish round" on the waiting screen. */
  giveUp?: Promise<void>;
}

export type FallView =
  | { kind: 'opening' }
  | { kind: 'waiting'; joinUrl: string; expiresInSec: number; byNick: string | null }
  | { kind: 'countdown'; n: number }
  | { kind: 'ended'; reason: 'expired' | 'refused' | 'offline' | 'gave_up'; message: string };

export interface Fall {
  runId: string;
  round: RoundDescriptor;
  config: RoundConfig;
  inputs: readonly Input[];
  fellAtStep: number;
  height: number;
}

export type FallResult = { kind: 'end' } | { kind: 'continue'; permit: { kind: 'revive'; id: string } };

interface ReviveStatus { state: string; byNick: string | null; expiresInSec: number | null }

const POLL_MS = 2000;
const OPEN_TRIES = 4;

const TEXT: Record<string, string> = {
  revive_disabled: 'Revives are off right now.',
  revive_limit: 'This round was already revived.',
  old_event: 'The event was reset. This round is over.',
  bad_signature: 'This round cannot be revived.',
};

/**
 * The fallen player's side, from GET REVIVED to the 3-2-1. The frozen record
 * is written before the first request, so a refresh can come back to the same
 * call; it stays until the run is sent (index.ts removes it then) or the call
 * ends here.
 */
export async function reviveFlow(fall: Fall, me: { playerId: string; nick: string }, deps: Deps, resume?: FrozenRun): Promise<FallResult> {
  const reviveId = resume?.reviveId ?? deps.uuid();
  const frozen: FrozenRun = resume ?? {
    v: 1, runId: fall.runId, reviveId, round: fall.round, config: fall.config,
    inputs: fall.inputs.map((x) => [x[0], x[1], x[2]] as const), fellAtStep: fall.fellAtStep, height: fall.height, savedAt: deps.now(),
  };
  if (!resume) saveFrozen(deps.store, frozen);
  const end = (reason: 'expired' | 'refused' | 'offline' | 'gave_up', message: string): FallResult => {
    removeFrozen(deps.store, fall.runId);
    deps.show({ kind: 'ended', reason, message });
    return { kind: 'end' };
  };

  let gaveUp = false;
  void deps.giveUp?.then(() => { gaveUp = true; });

  // 1. Open. The same reviveId on every try: the server keeps one revive for it.
  if (!resume) {
    deps.show({ kind: 'opening' });
    const body = { reviveId, playerId: me.playerId, nick: me.nick, runId: fall.runId, round: fall.round, atStep: fall.fellAtStep, height: fall.height };
    let opened: Reply | null = null;
    for (let i = 0; i < OPEN_TRIES && !opened; i += 1) {
      try {
        opened = await deps.call('POST', '/api/revive', body);
      } catch {
        await deps.sleep(1000 * 2 ** i);
      }
    }
    if (!opened) return end('offline', 'No connection. Finish the round and try again later.');
    if (opened.status !== 200) {
      const code = (opened.json as { error?: string } | null)?.error ?? '';
      return end('refused', TEXT[code] ?? 'The revive could not start.');
    }
  }

  // 2. Wait for the recruit, reading every 2 s.
  let reopened = false;
  for (;;) {
    if (gaveUp) return end('gave_up', 'Round finished.');
    let status: ReviveStatus | null = null;
    try {
      const r = await deps.call('GET', `/api/revive/${reviveId}`);
      if (r.status === 200) status = r.json as ReviveStatus;
      else if (r.status === 404 && resume && !reopened) {
        // The page was refreshed after the call was saved but before the server had it
        // (review 06, finding A4): send the same open command once, with the same id.
        reopened = true;
        const body = { reviveId, playerId: me.playerId, nick: me.nick, runId: fall.runId, round: fall.round, atStep: fall.fellAtStep, height: fall.height };
        const o = await deps.call('POST', '/api/revive', body);
        if (o.status !== 200) {
          const code = (o.json as { error?: string } | null)?.error ?? '';
          return end('refused', TEXT[code] ?? 'The revive could not start.');
        }
        continue;
      } else if (r.status === 404) return end('refused', 'The revive is gone.');
    } catch {
      // a lost read changes nothing; read again
    }
    if (status) {
      if (status.state === 'ready') break;
      if (status.state === 'expired' || status.state === 'used') return end('expired', 'Nobody came in time. The round is over.');
      deps.show({ kind: 'waiting', joinUrl: joinUrlOf(reviveId), expiresInSec: status.expiresInSec ?? 0, byNick: status.byNick });
    }
    await deps.sleep(POLL_MS);
  }

  // 3. Revived: 3-2-1, then the game adds CONTINUE at the fall step and goes on.
  for (const n of [3, 2, 1]) {
    deps.show({ kind: 'countdown', n });
    await deps.sleep(1000);
  }
  return { kind: 'continue', permit: { kind: 'revive', id: reviveId } };
}

/**
 * The fall, from its first frame. There is no choice screen in between: the
 * revive opens at once and the QR code is shown; "Finish round" on that screen
 * (deps.giveUp) is the way out. Without a connection the screen says so and
 * waits for "Finish round". Off for the round: nothing is shown.
 */
export async function fallFlow(
  fall: Fall,
  online: boolean,
  me: () => Promise<{ playerId: string; nick: string }>,
  deps: Deps,
  resume?: FrozenRun,
): Promise<FallResult> {
  if (!fall.config.reviveEnabled) return { kind: 'end' };
  if (!resume && !online) {
    deps.show({ kind: 'ended', reason: 'offline', message: 'No connection, so no revive this time.' });
    await deps.giveUp;
    return { kind: 'end' };
  }
  return reviveFlow(fall, await me(), deps, resume);
}

/** The address in the QR code: this page with ?r={reviveId}. */
export function joinUrlOf(reviveId: string): string {
  const origin = typeof location !== 'undefined' ? location.origin : '';
  return `${origin}/?r=${reviveId}`;
}

/** ?r={reviveId} of the address this page was opened with, or null. */
export function reviveIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get('r');
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

export interface Mission {
  forNick: string;
  /** After 900 steps of the recruit's own round. */
  report: (round: RoundDescriptor, inputs: readonly Input[], steps: number) => Promise<'ready' | 'not_alive' | 'failed'>;
}

/**
 * The recruit's side. A phone whose identity was not made under the browser
 * lock never answers a call (ugovor, sections 6 and 11): it plays normally.
 * Any refusal also means: play normally.
 */
export async function claimMission(reviveId: string, me: { playerId: string; nick: string; locked: boolean }, deps: Pick<Deps, 'call'>): Promise<Mission | null> {
  if (!me.locked) return null;
  let r: Reply;
  try {
    r = await deps.call('POST', `/api/revive/${reviveId}/claim`, { playerId: me.playerId, nick: me.nick });
  } catch {
    return null;
  }
  if (r.status !== 200) return null;
  const forNick = (r.json as { forNick: string }).forNick;
  return {
    forNick,
    async report(round, inputs, steps) {
      const body = { playerId: me.playerId, round, steps, inputs: inputs.map((x) => [x[0], x[1], x[2]]) };
      // Repeated on a lost reply: the server keeps one outcome for revive.ready:{reviveId}.
      for (let i = 0; i < 4; i += 1) {
        try {
          const res = await deps.call('POST', `/api/revive/${reviveId}/ready`, body);
          if (res.status === 200) return 'ready';
          return (res.json as { error?: string } | null)?.error === 'not_alive' ? 'not_alive' : 'failed';
        } catch {
          await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i));
        }
      }
      return 'failed';
    },
  };
}
