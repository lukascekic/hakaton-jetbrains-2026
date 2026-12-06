// The phone's link to the server (client/src/net), against a fake fetch and a
// fake localStorage. Each test loads the module fresh.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION, type RunResponse } from '@hakaton/contract';
import type { FinishedRun, RunState } from '../src/net/index';

class MemoryStorage {
  readonly data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}
const broken = new Proxy({}, { get() { throw new Error('SecurityError: storage is disabled'); } });

// The server speaks the phone's own contract version; an older one is a separate case (review 06, B2).
const OUR = { 'X-Contract-Version': String(CONTRACT_VERSION), 'Content-Type': 'application/json' };
const reply = (status: number, body: unknown, ours = true) =>
  new Response(JSON.stringify(body), { status, headers: ours ? OUR : { 'Content-Type': 'application/json' } });

const round = {
  epoch: 1, hour: 495922, variant: 0, seed: 1830492211, simVersion: 1,
  packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: 'a'.repeat(64),
};
const run: FinishedRun = { round, steps: 120, inputs: [[0, 1, 512], [6, 1, 640]], claim: { height: 42, hash: '5d41402a' } };
const accepted = (runId: string): RunResponse => ({
  runId, status: 'accepted', height: 42, verify: 'replay', mismatch: false, permitUsed: false,
  epoch: 1, hour: 495922, onTable: true, why: null,
});

async function freshNet(storage: unknown, fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal('fetch', fetchMock);
  const net = await import('../src/net/index');
  const states: RunState[] = [];
  net.onRunState((s) => states.push(s));
  return { net, fetchMock, states };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('net', () => {
  it('with a localStorage that throws, the run is kept in memory and still sent', async () => {
    const { net, fetchMock, states } = await freshNet(broken, async (_url, init) => {
      const body = JSON.parse(String(init!.body)) as { runId: string };
      return reply(200, accepted(body.runId));
    });
    const me = await net.initNet();
    expect(me.storageOk).toBe(false);
    expect(me.playerId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const first = net.submitRun(run);
    expect(first.kind).toBe('memory');
    await vi.waitFor(() => expect(states.map((s) => s.kind)).toContain('accepted'));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/run');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toMatchObject({ runId: first.runId, playerId: me.playerId, nick: me.nick, round, steps: 120, claim: run.claim });
  });

  it('a 200 or 403 without X-Contract-Version does not delete the saved run; our 200 does', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    const answers = [
      () => reply(200, { hello: 'portal' }, false),
      () => reply(403, { hello: 'portal' }, false),
      (runId: string) => reply(200, accepted(runId)),
    ];
    const { net, fetchMock, states } = await freshNet(storage, async (_url, init) => {
      const body = JSON.parse(String(init!.body)) as { runId: string };
      return answers[fetchMock.mock.calls.length - 1]!(body.runId);
    });
    await net.initNet();
    const first = net.submitRun(run);
    expect(first.kind).toBe('saved');
    const key = `game.cmd.run:${first.runId}`;
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({ path: '/api/run', body: { runId: first.runId } });

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.getItem(key)).not.toBeNull();

    await vi.advanceTimersByTimeAsync(1000); // retry after 1 s
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(storage.getItem(key)).not.toBeNull();
    expect(states).toEqual([]);

    await vi.advanceTimersByTimeAsync(2000); // retry after 2 s
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(storage.getItem(key)).toBeNull();
    expect(states).toEqual([{ kind: 'accepted', runId: first.runId, response: accepted(first.runId) }]);
  });

  it('our 503 keeps the run, our 409 deletes it and reports the code', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    const answers = [() => reply(503, { error: 'unavailable', message: '' }), () => reply(409, { error: 'id_conflict', message: '' })];
    const { net, fetchMock, states } = await freshNet(storage, async () => answers[fetchMock.mock.calls.length - 1]!());
    await net.initNet();
    const first = net.submitRun(run);
    await vi.advanceTimersByTimeAsync(0);
    expect(storage.getItem(`game.cmd.run:${first.runId}`)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(storage.getItem(`game.cmd.run:${first.runId}`)).toBeNull();
    expect(states).toEqual([{ kind: 'rejected', runId: first.runId, error: 'id_conflict' }]);
  });

  it('a run saved by an earlier page load is sent again at start', async () => {
    const storage = new MemoryStorage();
    const runId = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
    storage.setItem(`game.cmd.run:${runId}`, JSON.stringify({ path: '/api/run', body: { runId } }));
    const { net, states } = await freshNet(storage, async () => reply(200, accepted(runId)));
    await net.initNet();
    await vi.waitFor(() => expect(states).toEqual([{ kind: 'accepted', runId, response: accepted(runId) }]));
    expect(storage.getItem(`game.cmd.run:${runId}`)).toBeNull();
  });

  it('the player id is made once under the browser lock and kept', async () => {
    const storage = new MemoryStorage();
    const request = vi.fn(async (_name: string, cb: () => Promise<string>) => cb());
    vi.stubGlobal('navigator', { locks: { request } });
    const { net } = await freshNet(storage, async () => { throw new Error('offline'); });
    const me = await net.initNet();
    expect(request).toHaveBeenCalledWith('game.player', expect.any(Function));
    expect(storage.getItem('game.player')).toBe(me.playerId);
    expect(me.storageOk).toBe(true);
  });

  it('without a network, loadRound uses the last saved round', async () => {
    const storage = new MemoryStorage();
    const pack = { formatVersion: 1, packId: 'kotlin', title: 'Kotlin', lang: 'sr', pairs: [] };
    const roundRes = { round, config: { difficulty: 2, reviveEnabled: false, bankRequired: false, bankSymbols: 10, sim: {} }, packUrl: '/content/kotlin.3f9a1c2e.json', hourClosesInSec: 100, nick: null };
    storage.setItem('game.round', JSON.stringify(roundRes));
    storage.setItem('game.pack.3f9a1c2e', JSON.stringify(pack));
    const { net } = await freshNet(storage, async () => { throw new TypeError('Failed to fetch'); });
    await net.initNet();
    const info = await net.loadRound();
    expect(info).toMatchObject({ fromCache: true, round, pack });
  });
});

describe('changeNick (Luka, 2026-12-06: the nickname is changed in the code line)', () => {
  it('sends POST /api/player with a new changeId and keeps the name only after the server saved it', async () => {
    const storage = new MemoryStorage();
    const { net, fetchMock } = await freshNet(storage, async () => reply(200, { changeId: 'x', status: 'saved' }));
    const me = await net.initNet();
    expect(await net.changeNick('  Mika  ')).toBe('saved');
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/api/player');
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ playerId: me.playerId, nick: 'Mika' });
    expect(body.changeId).toMatch(/^[0-9a-f-]{36}$/);
    expect(me.nick).toBe('Mika');
    expect(storage.getItem('game.nick')).toBe('Mika');
  });

  it('a name the rules refuse is not sent', async () => {
    const { net, fetchMock } = await freshNet(new MemoryStorage(), async () => reply(200, {}));
    await net.initNet();
    const before = fetchMock.mock.calls.length;
    expect(await net.changeNick('<script>')).toBe('invalid');
    expect(await net.changeNick('a'.repeat(17))).toBe('invalid');
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('no server: failed, and the old name stays', async () => {
    const storage = new MemoryStorage();
    const { net } = await freshNet(storage, async () => { throw new TypeError('offline'); });
    const me = await net.initNet();
    const old = me.nick;
    expect(await net.changeNick('Mika')).toBe('failed');
    expect(me.nick).toBe(old);
    expect(storage.getItem('game.nick')).toBe(old);
  });
});
