// Adversarial data-integrity tests for client/src/net added by review 04 (call B).
// Not committed by the reviewer; lead reviews and commits/applies fixes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunResponse } from '@hakaton/contract';
import type { FinishedRun, RunState } from '../src/net/index';
import { runStateLines } from '../src/ui/texts';

class MemoryStorage {
  readonly data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

const OUR = { 'X-Contract-Version': '3', 'Content-Type': 'application/json' };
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

describe('review B — client/src/net data integrity', () => {
  it('truncated 200 JSON body (mid-stream drop with X-Contract-Version) must NOT delete the stored run', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    let calls = 0;
    const { net, states } = await freshNet(storage, async (_url, init) => {
      calls += 1;
      const body = JSON.parse(String(init!.body)) as { runId: string };
      if (calls === 1) {
        // Headers arrived (status 200 + X-Contract-Version), but JSON body was truncated mid-stream.
        return new Response('{"runId":', { status: 200, headers: OUR });
      }
      return new Response(JSON.stringify(accepted(body.runId)), { status: 200, headers: OUR });
    });
    await net.initNet();
    const first = net.submitRun(run);
    const key = `game.cmd.run:${first.runId}`;

    await vi.advanceTimersByTimeAsync(0);
    // Run must still be saved and NOT emitted as accepted with a null response.
    expect(storage.getItem(key)).not.toBeNull();
    for (const s of states) expect(() => runStateLines(s)).not.toThrow();

    await vi.advanceTimersByTimeAsync(1000);
    expect(storage.getItem(key)).toBeNull();
    expect(states).toEqual([{ kind: 'accepted', runId: first.runId, response: accepted(first.runId) }]);
  });

  it('QuotaExceededError on the run key only falls back to memory and still delivers the run', async () => {
    const storage = new MemoryStorage();
    const origSet = storage.setItem.bind(storage);
    storage.setItem = (k: string, v: string) => {
      if (k.startsWith('game.cmd.run:')) throw new Error('QuotaExceededError');
      origSet(k, v);
    };
    const { net, states } = await freshNet(storage, async (_url, init) => {
      const body = JSON.parse(String(init!.body)) as { runId: string };
      return new Response(JSON.stringify(accepted(body.runId)), { status: 200, headers: OUR });
    });
    await net.initNet();
    const first = net.submitRun(run);
    expect(first.kind).toBe('memory');
    await vi.waitFor(() => expect(states).toEqual([{ kind: 'accepted', runId: first.runId, response: accepted(first.runId) }]));
  });

  it('403 Forbidden from a captive portal (no X-Contract-Version) does NOT delete the saved run', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    const { net, states } = await freshNet(storage, async () =>
      new Response('<html>Blocked</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }),
    );
    await net.initNet();
    const first = net.submitRun(run);
    const key = `game.cmd.run:${first.runId}`;
    await vi.advanceTimersByTimeAsync(0);
    expect(storage.getItem(key)).not.toBeNull();
    expect(states).toEqual([]);
  });
});