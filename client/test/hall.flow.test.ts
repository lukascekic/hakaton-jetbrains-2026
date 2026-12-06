// The revive as the phones see it, against a fake server and a fake clock.
import { describe, expect, it } from 'vitest';
import type { RoundDescriptor } from '@hakaton/contract';
import { claimMission, fallFlow, reviveFlow, reviveIdFrom, type Deps, type FallView, type Reply } from '../src/hall/flow';
import { FROZEN_PREFIX, type KeyValue } from '../src/hall/frozen';

class MemoryStorage implements KeyValue {
  readonly map = new Map<string, string>();
  get length(): number { return this.map.size; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void { this.map.set(k, v); }
  removeItem(k: string): void { this.map.delete(k); }
}

const ROUND: RoundDescriptor = { epoch: 1, hour: 495922, variant: 0, seed: 1, simVersion: 1, packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: '0'.repeat(64) };
const FALL = {
  runId: '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f', round: ROUND,
  config: { difficulty: 2 as const, reviveEnabled: true, bankRequired: false, bankSymbols: 10, sim: {} },
  inputs: [[0, 1, 512]] as const, fellAtStep: 3120, height: 640,
};
const ME = { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10', nick: 'Kodee-4821' };
const REVIVE = 'c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c';

/** A fake server answering from a script, one function per path. */
function fake(script: (method: string, path: string, body: unknown) => Reply | 'offline') {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const views: FallView[] = [];
  const store = new MemoryStorage();
  const deps: Deps = {
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const r = script(method, path, body);
      if (r === 'offline') throw new Error('network');
      return r;
    },
    sleep: async () => undefined,
    now: () => 1_000_000,
    store,
    uuid: () => REVIVE,
    show: (v) => views.push(v),
  };
  return { deps, calls, views, store };
}

describe('the fallen player', () => {
  it('opens the revive at once after a fall, with no choice screen in between', async () => {
    const f = fake((method) => {
      if (method === 'POST') return { status: 200, json: { reviveId: REVIVE, state: 'open', joinUrl: 'x', expiresInSec: 600 } };
      return { status: 200, json: { state: 'ready', byNick: 'R', expiresInSec: null } };
    });
    let asked = 0;
    const result = await fallFlow(FALL, true, async () => { asked += 1; return ME; }, f.deps);
    expect(result).toEqual({ kind: 'continue', permit: { kind: 'revive', id: REVIVE } });
    expect(asked).toBe(1);
    // The first thing shown is the call opening, and the first request is POST /api/revive.
    expect(f.views[0]).toEqual({ kind: 'opening' });
    expect(f.calls[0]).toMatchObject({ method: 'POST', path: '/api/revive' });
  });

  it('without a connection: a short note, no request, and the round ends on "Finish round"', async () => {
    const f = fake(() => { throw new Error('no request expected'); });
    let finish: () => void = () => undefined;
    f.deps.giveUp = new Promise<void>((ok) => { finish = ok; });
    let done = false;
    const result = fallFlow(FALL, false, async () => ME, f.deps).then((r) => { done = true; return r; });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(done).toBe(false);
    expect(f.views).toEqual([{ kind: 'ended', reason: 'offline', message: expect.any(String) }]);
    finish();
    expect(await result).toEqual({ kind: 'end' });
    expect(f.calls).toHaveLength(0);
    expect(f.store.map.size).toBe(0);
  });

  it('shows nothing when revives are off for the round', async () => {
    const f = fake(() => { throw new Error('no request expected'); });
    const off = { ...FALL, config: { ...FALL.config, reviveEnabled: false } };
    expect(await fallFlow(off, true, async () => ME, f.deps)).toEqual({ kind: 'end' });
    expect(f.views).toHaveLength(0);
    expect(f.calls).toHaveLength(0);
  });

  it('opens, waits while the recruit plays, counts 3-2-1 and continues with the permit', async () => {
    const states = ['open', 'claimed', 'claimed', 'ready'];
    const f = fake((method, path) => {
      if (method === 'POST') return { status: 200, json: { reviveId: REVIVE, state: 'open', joinUrl: 'x', expiresInSec: 600 } };
      const state = states.shift()!;
      return { status: 200, json: { reviveId: REVIVE, state, byNick: state === 'open' ? null : 'Kodee-9077', expiresInSec: state === 'ready' ? null : 500 } };
    });
    const result = await reviveFlow(FALL, ME, f.deps);
    expect(result).toEqual({ kind: 'continue', permit: { kind: 'revive', id: REVIVE } });
    expect(f.calls[0]).toEqual({ method: 'POST', path: '/api/revive', body: { reviveId: REVIVE, playerId: ME.playerId, nick: ME.nick, runId: FALL.runId, round: ROUND, atStep: 3120, height: 640 } });
    expect(f.views.map((v) => v.kind)).toEqual(['opening', 'waiting', 'waiting', 'waiting', 'countdown', 'countdown', 'countdown']);
    expect(f.views.filter((v) => v.kind === 'waiting').map((v) => (v as { byNick: string | null }).byNick)).toEqual([null, 'Kodee-9077', 'Kodee-9077']);
    // The frozen run stays until the run itself is answered.
    expect([...f.store.map.keys()]).toEqual([`${FROZEN_PREFIX}${FALL.runId}`]);
  });

  it('sends the same reviveId again after a lost reply', async () => {
    let tries = 0;
    const f = fake((method) => {
      if (method === 'POST') return ++tries < 3 ? 'offline' : { status: 200, json: {} };
      return { status: 200, json: { state: 'ready', byNick: 'R', expiresInSec: null } };
    });
    expect((await reviveFlow(FALL, ME, f.deps)).kind).toBe('continue');
    const opens = f.calls.filter((c) => c.method === 'POST');
    expect(opens).toHaveLength(3);
    expect(new Set(opens.map((c) => (c.body as { reviveId: string }).reviveId)).size).toBe(1);
  });

  it('ends the round when nobody comes in time, and forgets the frozen run', async () => {
    const f = fake((method) => (method === 'POST'
      ? { status: 200, json: {} }
      : { status: 200, json: { state: 'expired', byNick: null, expiresInSec: 0 } }));
    expect(await reviveFlow(FALL, ME, f.deps)).toEqual({ kind: 'end' });
    expect(f.views.at(-1)).toMatchObject({ kind: 'ended', reason: 'expired' });
    expect(f.store.map.size).toBe(0);
  });

  it('ends the round when the server refuses, with the reason', async () => {
    const f = fake(() => ({ status: 422, json: { error: 'revive_disabled' } }));
    expect(await reviveFlow(FALL, ME, f.deps)).toEqual({ kind: 'end' });
    expect(f.views.at(-1)).toEqual({ kind: 'ended', reason: 'refused', message: 'Revives are off right now.' });
  });

  it('ends the round without a network, after a few tries', async () => {
    const f = fake(() => 'offline');
    expect(await reviveFlow(FALL, ME, f.deps)).toEqual({ kind: 'end' });
    expect(f.views.at(-1)).toMatchObject({ kind: 'ended', reason: 'offline' });
  });

  it('comes back to the same call after a refresh, without opening a new one', async () => {
    const f = fake((method) => (method === 'POST'
      ? { status: 500, json: {} }
      : { status: 200, json: { state: 'ready', byNick: 'R', expiresInSec: null } }));
    const resume = { v: 1 as const, ...FALL, inputs: [[0, 1, 512] as const], reviveId: 'd3e4f5a6-b7c8-4d9e-8f01-23456789abcd', savedAt: 1 };
    const result = await reviveFlow(FALL, ME, f.deps, resume);
    expect(result).toEqual({ kind: 'continue', permit: { kind: 'revive', id: resume.reviveId } });
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('the recruit', () => {
  it('answers the call and reports the 900 steps', async () => {
    const f = fake((_m, path) => (path.endsWith('/claim')
      ? { status: 200, json: { reviveId: REVIVE, state: 'claimed', forNick: 'Kodee-4821' } }
      : { status: 200, json: { reviveId: REVIVE, state: 'ready' } }));
    const mission = await claimMission(REVIVE, { playerId: 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b', nick: 'Kodee-9077', locked: true }, f.deps);
    expect(mission?.forNick).toBe('Kodee-4821');
    expect(await mission!.report(ROUND, [[0, 1, 512]], 900)).toBe('ready');
    expect(f.calls.map((c) => c.path)).toEqual([`/api/revive/${REVIVE}/claim`, `/api/revive/${REVIVE}/ready`]);
  });

  it('plays normally when the call is taken or the phone has no browser lock', async () => {
    const taken = fake(() => ({ status: 422, json: { error: 'revive_taken' } }));
    expect(await claimMission(REVIVE, { ...ME, locked: true }, taken.deps)).toBeNull();
    const unlocked = fake(() => ({ status: 200, json: { forNick: 'x' } }));
    expect(await claimMission(REVIVE, { ...ME, locked: false }, unlocked.deps)).toBeNull();
    expect(unlocked.calls).toHaveLength(0);
  });

  it('says not_alive when the recruit fell before 900 steps', async () => {
    const f = fake((_m, path) => (path.endsWith('/claim') ? { status: 200, json: { forNick: 'A' } } : { status: 422, json: { error: 'not_alive' } }));
    const mission = await claimMission(REVIVE, { ...ME, locked: true }, f.deps);
    expect(await mission!.report(ROUND, [], 900)).toBe('not_alive');
  });

  it('reads only a well-formed reviveId from the address', () => {
    expect(reviveIdFrom(`?r=${REVIVE}`)).toBe(REVIVE);
    expect(reviveIdFrom('?r=../../x')).toBeNull();
    expect(reviveIdFrom('')).toBeNull();
  });
});
