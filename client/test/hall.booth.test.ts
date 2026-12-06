import { describe, expect, it } from 'vitest';
import { enterCode } from '../src/hall/booth';
import type { Reply } from '../src/hall/flow';

const RUN = { runId: '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f' };
const ME = { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10' };
function deps(answers: (Reply | 'offline')[]) {
  const bodies: unknown[] = [];
  let n = 0;
  return {
    bodies,
    d: {
      call: async (_m: 'POST', _p: string, body: unknown) => {
        bodies.push(body);
        const a = answers[Math.min(n++, answers.length - 1)]!;
        if (a === 'offline') throw new Error('network');
        return a;
      },
      uuid: () => '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928',
      sleep: async () => undefined,
    },
  };
}

describe('booth code on the phone', () => {
  it('says banked, and whether the run is now on the table', async () => {
    const { d, bodies } = deps([{ status: 200, json: { status: 'banked', onTable: true } }]);
    expect(await enterCode([3, 0, 5], RUN, ME, d)).toEqual({ kind: 'banked', onTable: true });
    expect(bodies[0]).toEqual({ bankId: '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928', playerId: ME.playerId, runId: RUN.runId, code: [3, 0, 5] });
  });
  it('says wrong with the attempts left, wait on 429, and closed on a final refusal', async () => {
    expect(await enterCode([1, 1, 1], RUN, ME, deps([{ status: 422, json: { error: 'wrong_code', attemptsLeft: 3 } }]).d)).toEqual({ kind: 'wrong', attemptsLeft: 3 });
    expect(await enterCode([1, 1, 1], RUN, ME, deps([{ status: 429, json: { error: 'rate_limited', retryAfterSec: 41 } }]).d)).toEqual({ kind: 'wait', seconds: 41 });
    expect((await enterCode([1, 1, 1], RUN, ME, deps([{ status: 422, json: { error: 'hour_closed' } }]).d)).kind).toBe('closed');
  });
  it('sends the same bankId again after a lost reply, and gives up offline after three tries', async () => {
    const lost = deps(['offline', { status: 200, json: { onTable: true } }]);
    expect((await enterCode([3, 0, 5], RUN, ME, lost.d)).kind).toBe('banked');
    expect(new Set(lost.bodies.map((b) => (b as { bankId: string }).bankId)).size).toBe(1);
    expect(await enterCode([3, 0, 5], RUN, ME, deps(['offline']).d)).toEqual({ kind: 'offline' });
  });
});
