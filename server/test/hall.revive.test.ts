// Rules of the revive by a recruit, case by case from docs/ugovor.md,
// section 6. No HTTP and no database here: decide, record one event, apply.
import { describe, expect, it } from 'vitest';
import {
  applyHallEvent, createHallState, decideClaim, decideOpen, decideReady, recruiters, REVIVE_TTL_MS,
  revivePermitValid, reviveStatus, type HallState,
} from '../src/hall/revive';
import type { StoredEvent } from '../src/store';

const FALLEN = 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10';
const RECRUIT = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';
const OTHER = '0d9b7f3a-2c44-4e8b-a1f0-5b6c7d8e9f00';
const REVIVE = 'c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c';
const RUN = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const T0 = 1_785_319_200_000;
const SIM = 1;
const facts = { reviveEnabled: true, publicUrl: 'https://example.test' };

/** A stand-in for the server: keeps every event, like the event table does. */
class World {
  h: HallState = createHallState();
  log: StoredEvent[] = [];
  epoch = 1;
  now = T0;

  ctx() { return { now: this.now, epoch: this.epoch }; }

  record(type: string, key: string | null, body: unknown, outcomeBody: unknown): void {
    const e: StoredEvent = {
      id: this.log.length + 1, ts: this.now, type, key, epoch: this.epoch, body,
      outcome: outcomeBody === null ? null : { status: 200, body: outcomeBody },
    };
    this.log.push(e);
    applyHallEvent(this.h, e);
  }

  open(reviveId = REVIVE, runId = RUN, playerId = FALLEN, nick = 'Kodee-4821', atStep = 3120) {
    const req = { reviveId, playerId, nick, runId, round: { epoch: this.epoch }, atStep, height: 640 };
    const d = decideOpen(this.h, this.ctx(), req, facts);
    if (d.ok) this.record('revive_opened', `revive.open:${reviveId}`, req, d.body);
    return d;
  }

  claim(playerId = RECRUIT, reviveId = REVIVE, nick = 'Kodee-9077') {
    const req = { playerId, nick };
    const d = decideClaim(this.h, this.ctx(), reviveId, req);
    if (d.ok) this.record('revive_claimed', `revive.claim:${reviveId}:${playerId}`, req, d.body);
    return d;
  }

  ready(playerId = RECRUIT, reviveId = REVIVE, alive = true, round = { epoch: this.epoch, simVersion: SIM }) {
    const req = { playerId, round };
    const d = decideReady(this.h, this.ctx(), reviveId, req, { simVersion: SIM, aliveAfterReplay: alive });
    if (d.ok) this.record('revive_ready', `revive.ready:${reviveId}`, req, d.body);
    return d;
  }

  /** Accepts a run the way POST /api/run does: the permit is spent in the same event. */
  run(runId: string, playerId: string, permitId?: string, continueStep = 3120): boolean {
    const used = permitId !== undefined && revivePermitValid(this.h, { runId, permitId, continueStep });
    this.record(
      'run_accepted', `run:${runId}`,
      { runId, playerId, ...(permitId ? { permit: { kind: 'revive', id: permitId } } : {}) },
      { runId, permitUsed: used },
    );
    return used;
  }

  reset(): void {
    this.record('event_reset', 'op.reset:x', {}, {});
    this.epoch += 1;
  }

  rebuilt(): HallState {
    const h = createHallState();
    for (const e of this.log) applyHallEvent(h, e);
    return h;
  }
}

const error = (d: { ok: boolean; error?: string }) => (d.ok ? 'ok' : d.error);
const plain = (h: HallState) => JSON.parse(JSON.stringify({
  revives: [...h.revives], byRun: [...h.reviveByRun], banked: [...h.banked],
  recruits: [...h.recruits].map(([k, v]) => [k, [...v]]), withRun: [...h.playersWithRun].map(([k, v]) => [k, [...v]]),
}));

describe('revive: the whole path', () => {
  it('goes open, claimed, ready, used, and the status says so at each step', () => {
    const w = new World();
    expect(w.open()).toEqual({
      ok: true,
      body: { reviveId: REVIVE, state: 'open', joinUrl: `https://example.test/?r=${REVIVE}`, expiresInSec: 600 },
    });
    expect(reviveStatus(w.h, REVIVE, w.now)).toEqual({ reviveId: REVIVE, state: 'open', byNick: null, expiresInSec: 600 });

    w.now += 88_000;
    expect(w.claim()).toEqual({ ok: true, body: { reviveId: REVIVE, state: 'claimed', forNick: 'Kodee-4821' } });
    expect(reviveStatus(w.h, REVIVE, w.now)).toEqual({ reviveId: REVIVE, state: 'claimed', byNick: 'Kodee-9077', expiresInSec: 512 });

    w.now += 20_000;
    expect(w.ready()).toEqual({ ok: true, body: { reviveId: REVIVE, state: 'ready' } });
    expect(reviveStatus(w.h, REVIVE, w.now)).toEqual({ reviveId: REVIVE, state: 'ready', byNick: 'Kodee-9077', expiresInSec: null });

    expect(w.run(RUN, FALLEN, REVIVE)).toBe(true);
    expect(reviveStatus(w.h, REVIVE, w.now)).toEqual({ reviveId: REVIVE, state: 'used', byNick: 'Kodee-9077', expiresInSec: null });
  });

  it('is unknown before it is opened', () => {
    const w = new World();
    expect(reviveStatus(w.h, REVIVE, w.now)).toBeNull();
    expect(error(w.claim())).toBe('not_found');
    expect(error(w.ready())).toBe('not_found');
  });

  it('gives the same state when rebuilt from the events (I4)', () => {
    const w = new World();
    w.open();
    w.claim();
    w.ready();
    w.run(RUN, FALLEN, REVIVE);
    w.reset();
    expect(plain(w.rebuilt())).toEqual(plain(w.h));
  });
});

describe('revive: opening', () => {
  it('allows one revive for a run, also after the first one expired', () => {
    const w = new World();
    w.open();
    expect(error(w.open('11111111-1111-4111-8111-111111111111'))).toBe('revive_limit');
    w.now += REVIVE_TTL_MS;
    expect(error(w.open('11111111-1111-4111-8111-111111111111'))).toBe('revive_limit');
  });

  it('refuses when revives are switched off, and a round from before a reset', () => {
    const w = new World();
    const req = { reviveId: REVIVE, playerId: FALLEN, nick: 'A', runId: RUN, round: { epoch: 1 }, atStep: 10, height: 1 };
    expect(error(decideOpen(w.h, w.ctx(), req, { ...facts, reviveEnabled: false }))).toBe('revive_disabled');
    w.reset();
    expect(error(decideOpen(w.h, w.ctx(), req, facts))).toBe('old_event');
  });
});

describe('revive: who may be the recruit', () => {
  it('refuses the player who fell', () => {
    const w = new World();
    w.open();
    expect(error(w.claim(FALLEN))).toBe('self_revive');
  });

  it('refuses an identity that already has an accepted run', () => {
    const w = new World();
    w.run('22222222-2222-4222-8222-222222222222', RECRUIT);
    w.open();
    expect(error(w.claim())).toBe('not_new');
  });

  it('lets an identity be a recruit once, also when its first call expired', () => {
    const w = new World();
    w.open();
    w.claim();
    w.now += REVIVE_TTL_MS; // the first call runs out, claimed and never ready
    const second = '33333333-3333-4333-8333-333333333333';
    w.open(second, '44444444-4444-4444-8444-444444444444', OTHER, 'Mika');
    expect(error(w.claim(RECRUIT, second))).toBe('not_new');
  });

  it('counts by event: after a reset a former recruit and a former player are new again', () => {
    const w = new World();
    const played = '77777777-7777-4777-8777-777777777777';
    w.run('22222222-2222-4222-8222-222222222222', played);
    w.open();
    w.claim();
    w.reset();
    const second = '33333333-3333-4333-8333-333333333333';
    w.open(second, '44444444-4444-4444-8444-444444444444', OTHER, 'Mika');
    expect(w.claim(RECRUIT, second).ok).toBe(true);
    const third = '88888888-8888-4888-8888-888888888888';
    w.open(third, '99999999-9999-4999-8999-999999999999', FALLEN, 'Kodee-4821');
    expect(w.claim(played, third).ok).toBe(true);
    // Inside the new event the rule holds again.
    const fourth = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    w.open(fourth, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', OTHER, 'Mika');
    expect(error(w.claim(RECRUIT, fourth))).toBe('not_new');
  });

  it('takes one recruit for a call: the second one finds it taken', () => {
    const w = new World();
    w.open();
    expect(w.claim(RECRUIT).ok).toBe(true);
    expect(error(w.claim(OTHER))).toBe('revive_taken');
    // The one who was refused did not spend the right to be a recruit.
    expect(w.h.recruits.get(1)?.has(OTHER) ?? false).toBe(false);
  });

  it('refuses a call that ran out, exactly at 600 s', () => {
    const w = new World();
    w.open();
    w.now += REVIVE_TTL_MS - 1;
    expect(reviveStatus(w.h, REVIVE, w.now)?.state).toBe('open');
    w.now += 1;
    expect(reviveStatus(w.h, REVIVE, w.now)).toEqual({ reviveId: REVIVE, state: 'expired', byNick: null, expiresInSec: 0 });
    expect(error(w.claim())).toBe('revive_expired');
  });
});

describe('revive: ready', () => {
  it('needs the claimed state and the same recruit', () => {
    const w = new World();
    w.open();
    expect(error(w.ready())).toBe('not_claimed');
    w.claim();
    expect(error(w.ready(OTHER))).toBe('not_your_revive');
    expect(w.ready().ok).toBe(true);
    expect(error(w.ready())).toBe('not_claimed'); // already ready
  });

  it('lets the recruit try again after a round in which it did not survive', () => {
    const w = new World();
    w.open();
    w.claim();
    expect(error(w.ready(RECRUIT, REVIVE, false))).toBe('not_alive');
    expect(reviveStatus(w.h, REVIVE, w.now)?.state).toBe('claimed');
    expect(w.ready(RECRUIT, REVIVE, true).ok).toBe(true);
  });

  it('refuses another version of the simulation with 409, before the replay result counts', () => {
    const w = new World();
    w.open();
    w.claim();
    const d = w.ready(RECRUIT, REVIVE, true, { epoch: 1, simVersion: SIM + 1 });
    expect(d).toMatchObject({ ok: false, status: 409, error: 'version_mismatch' });
  });

  it('runs out when the recruit is not ready within 600 s of the opening', () => {
    const w = new World();
    w.open();
    w.now += 500_000;
    w.claim();
    w.now += 100_000;
    expect(error(w.ready())).toBe('revive_expired');
  });
});

describe('revive: the permit (I9)', () => {
  const ready = () => {
    const w = new World();
    w.open();
    w.claim();
    w.ready();
    return w;
  };

  it('does not run out once it is ready', () => {
    const w = ready();
    w.now += 2 * 3_600_000;
    expect(w.run(RUN, FALLEN, REVIVE)).toBe(true);
  });

  it('is spent once: a second run with the same permit finds it used', () => {
    const w = ready();
    expect(w.run(RUN, FALLEN, REVIVE)).toBe(true);
    expect(w.run('55555555-5555-4555-8555-555555555555', FALLEN, REVIVE)).toBe(false);
    expect(w.run(RUN, FALLEN, REVIVE)).toBe(false);
  });

  it('holds only for its run and its fall step', () => {
    const w = ready();
    expect(revivePermitValid(w.h, { runId: '55555555-5555-4555-8555-555555555555', permitId: REVIVE, continueStep: 3120 })).toBe(false);
    expect(revivePermitValid(w.h, { runId: RUN, permitId: REVIVE, continueStep: 3121 })).toBe(false);
    expect(revivePermitValid(w.h, { runId: RUN, permitId: OTHER, continueStep: 3120 })).toBe(false);
    expect(revivePermitValid(w.h, { runId: RUN, permitId: REVIVE, continueStep: 3120 })).toBe(true);
  });

  it('is not valid before ready', () => {
    const w = new World();
    w.open();
    expect(revivePermitValid(w.h, { runId: RUN, permitId: REVIVE, continueStep: 3120 })).toBe(false);
    w.claim();
    expect(revivePermitValid(w.h, { runId: RUN, permitId: REVIVE, continueStep: 3120 })).toBe(false);
  });
});

describe('revive: event reset', () => {
  it('ends a call that is open or claimed; answering it afterwards is old_event', () => {
    const w = new World();
    w.open();
    const second = '33333333-3333-4333-8333-333333333333';
    w.open(second, '44444444-4444-4444-8444-444444444444', OTHER, 'Mika');
    w.claim(RECRUIT, second);
    w.reset();
    expect(reviveStatus(w.h, REVIVE, w.now)?.state).toBe('expired');
    expect(reviveStatus(w.h, second, w.now)?.state).toBe('expired');
    expect(error(w.claim('66666666-6666-4666-8666-666666666666'))).toBe('old_event');
    expect(error(w.ready(RECRUIT, second))).toBe('old_event');
  });

  it('keeps a ready permit valid for its run, and leaves a used one alone', () => {
    const w = new World();
    w.open();
    w.claim();
    w.ready();
    w.reset();
    expect(reviveStatus(w.h, REVIVE, w.now)?.state).toBe('ready');
    expect(w.run(RUN, FALLEN, REVIVE)).toBe(true);
    w.reset();
    expect(reviveStatus(w.h, REVIVE, w.now)?.state).toBe('used');
  });

  it('refuses ready when the recruit sends a round from before the reset', () => {
    const w = new World();
    w.open();
    w.claim();
    expect(error(w.ready(RECRUIT, REVIVE, true, { epoch: 0, simVersion: SIM }))).toBe('old_event');
  });
});

describe('recruiters table', () => {
  it('counts revives that reached ready by the player who fell, earlier first on a tie', () => {
    const w = new World();
    const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
    // OTHER reaches one ready first, FALLEN second; then FALLEN reaches two.
    w.open(id(1), id(2), OTHER, 'Mika');
    w.claim(id(3), id(1));
    w.ready(id(3), id(1));
    w.open(id(4), id(5), FALLEN, 'Kodee-4821');
    w.claim(id(6), id(4));
    w.ready(id(6), id(4));
    expect(recruiters(w.h, 1)).toEqual([{ rank: 1, playerId: OTHER, count: 1 }, { rank: 2, playerId: FALLEN, count: 1 }]);
    w.open(id(7), id(8), FALLEN, 'Kodee-4821');
    w.claim(id(9), id(7));
    w.ready(id(9), id(7));
    expect(recruiters(w.h, 1)).toEqual([{ rank: 1, playerId: FALLEN, count: 2 }, { rank: 2, playerId: OTHER, count: 1 }]);
    // An open call does not count, a hidden player is left out, another event has its own table.
    w.open(id(0), '99999999-9999-4999-8999-999999999999', OTHER, 'Mika');
    expect(recruiters(w.h, 1, new Set([FALLEN]))).toEqual([{ rank: 1, playerId: OTHER, count: 1 }]);
    expect(recruiters(w.h, 2)).toEqual([]);
  });
});
