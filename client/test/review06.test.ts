// Findings A1, A4 and A6 of review 06, round 1.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoundDescriptor } from '@hakaton/contract';
import { reviveFlow, type Deps, type Reply } from '../src/hall/flow';
import type { KeyValue } from '../src/hall/frozen';

class MemoryStorage implements KeyValue {
  readonly data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}
const OUR = { 'X-Contract-Version': '4', 'Content-Type': 'application/json' };
const ROUND: RoundDescriptor = { epoch: 1, hour: 495922, variant: 0, seed: 1, simVersion: 2, packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: '0'.repeat(64) };
const RUN_ID = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const REVIVE = 'c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('A1: a run already kept is never replaced, and its frozen record is not offered again', () => {
  it('keeps the first body under a runId', async () => {
    vi.resetModules();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const net = await import('../src/net/index');
    await net.initNet();
    const first = { round: ROUND, steps: 300, inputs: [[0, 1, 512], [120, 3, 0]] as const, claim: { height: 90, hash: 'aaaaaaaa' }, permit: { kind: 'revive' as const, id: REVIVE }, runId: RUN_ID };
    expect(net.submitRun(first).kind).toBe('saved');
    const second = { round: ROUND, steps: 101, inputs: [[0, 1, 512]] as const, claim: { height: 40, hash: 'bbbbbbbb' }, runId: RUN_ID };
    expect(net.submitRun(second).kind).toBe('saved');
    const kept = JSON.parse(storage.getItem(`game.cmd.run:${RUN_ID}`)!);
    expect(kept.body.steps).toBe(300);
    expect(kept.body.permit).toEqual({ kind: 'revive', id: REVIVE });
  });

  it('drops a frozen run whose run is already kept for sending', async () => {
    vi.resetModules();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    storage.setItem(`game.frozen.${RUN_ID}`, JSON.stringify({
      v: 1, runId: RUN_ID, reviveId: REVIVE, round: ROUND,
      config: { difficulty: 2, reviveEnabled: true, bankRequired: false, bankSymbols: 10, sim: {} },
      inputs: [[0, 1, 512]], fellAtStep: 120, height: 90, savedAt: Date.now(),
    }));
    const hall = await import('../src/hall/index');
    expect(hall.frozenRun()?.runId).toBe(RUN_ID);
    storage.setItem(`game.cmd.run:${RUN_ID}`, JSON.stringify({ path: '/api/run', body: {} }));
    expect(hall.frozenRun()).toBeNull();
    expect(storage.getItem(`game.frozen.${RUN_ID}`)).toBeNull();
  });
});

describe('A4: a resumed call the server never received is opened again', () => {
  it('sends the same open command once after a 404, then waits as usual', async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    let opened = false;
    const deps: Deps = {
      call: async (method, path, body) => {
        calls.push({ method, path, body });
        if (method === 'POST') { opened = true; return { status: 200, json: {} } as Reply; }
        return (opened ? { status: 200, json: { state: 'ready', byNick: 'R', expiresInSec: null } } : { status: 404, json: { error: 'not_found' } }) as Reply;
      },
      sleep: async () => undefined, now: () => 1, store: new MemoryStorage(), uuid: () => 'x', show: () => undefined,
    };
    const fall = { runId: RUN_ID, round: ROUND, config: { difficulty: 2 as const, reviveEnabled: true, bankRequired: false, bankSymbols: 10, sim: {} }, inputs: [[0, 1, 512]] as const, fellAtStep: 120, height: 90 };
    const resume = { v: 1 as const, ...fall, inputs: [[0, 1, 512] as const], reviveId: REVIVE, savedAt: 1 };
    const result = await reviveFlow(fall, { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10', nick: 'Pao' }, deps, resume);
    expect(result).toEqual({ kind: 'continue', permit: { kind: 'revive', id: REVIVE } });
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({ reviveId: REVIVE, runId: RUN_ID, atStep: 120, height: 90 });
  });
});

describe('A6: only a granted lock with kept storage lets the phone answer a call', () => {
  const load = async (locks: unknown, storage: unknown) => {
    vi.resetModules();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('navigator', { locks, onLine: true });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: OUR })));
    const net = await import('../src/net/index');
    await net.initNet();
    return net.identityLocked();
  };
  it('is true with a granted lock and working storage', async () => {
    expect(await load({ request: async (_n: string, cb: () => unknown) => cb() }, new MemoryStorage())).toBe(true);
  });
  it('is false when the lock request fails', async () => {
    expect(await load({ request: async () => { throw new Error('denied'); } }, new MemoryStorage())).toBe(false);
  });
  it('is false without locks, and with a lock but no storage', async () => {
    expect(await load(undefined, new MemoryStorage())).toBe(false);
    const broken = new Proxy({}, { get() { throw new Error('SecurityError'); } });
    expect(await load({ request: async (_n: string, cb: () => unknown) => cb() }, broken)).toBe(false);
  });
});

describe('B2: a refusal from a server on an older contract is not final', () => {
  it('keeps the run and does not report it as rejected', async () => {
    vi.resetModules();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'invalid', message: 'too many inputs' }), {
      status: 400, headers: { 'X-Contract-Version': '3', 'Content-Type': 'application/json' },
    })));
    const net = await import('../src/net/index');
    const states: string[] = [];
    net.onRunState((s) => states.push(s.kind));
    await net.initNet();
    const r = net.submitRun({ round: ROUND, steps: 300, inputs: [[0, 1, 512]], claim: { height: 90, hash: 'aaaaaaaa' }, runId: RUN_ID });
    expect(r.kind).toBe('saved');
    await new Promise((ok) => setTimeout(ok, 50));
    expect(storage.getItem(`game.cmd.run:${RUN_ID}`)).not.toBeNull();
    expect(states).not.toContain('rejected');
  });
});
