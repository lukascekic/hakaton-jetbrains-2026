// The round after a fall (order 05-3), with a fake hall and a fake game: what
// the phone asks the hall, how it goes on after a revive, and what it sends.
import type { Pack, RoundConfig, RoundDescriptor } from '@hakaton/contract';
import type { Input, Result, View } from '@hakaton/sim';
import { describe, expect, it, vi } from 'vitest';
import type { GameEnd, GameSetup } from '../src/game/game';
import type { FinishedRun, RunState } from '../src/net';
import type { Fall, FallResult, Mission } from '../src/ui/hall-port';
import { continueFrom, MISSION_STEPS, runRound, type RoundDeps, type RoundDone, type RoundPlan } from '../src/ui/round';

const runId = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const permit = { kind: 'revive' as const, id: '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928' };
const round: RoundDescriptor = {
  epoch: 1, hour: 495922, variant: 0, seed: 1830492211, simVersion: 1,
  packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: 'a'.repeat(64),
};
const config = (reviveEnabled: boolean): RoundConfig => ({ difficulty: 2, reviveEnabled, bankRequired: false, bankSymbols: 10, sim: { gravity: 90 } });
const pack: Pack = {
  formatVersion: 1, packId: 'kotlin', title: 'Kotlin', lang: 'en',
  pairs: [{ id: 'null-safe-call', enemy: { icon: 'ghost', label: 'null' }, right: { chip: '?.' }, traps: [{ chip: '!!', why: 'Throws.' }], fixed: 'user?.name', ask: 'When is !! fine?' }],
};
const host = {} as HTMLElement;

const fell = (fellAtStep: number, inputs: readonly Input[], height = 842): GameEnd => ({
  steps: fellAtStep + 1, inputs, end: 'fell',
  result: { height, hash: '5d41402a', steps: fellAtStep + 1, alive: false, fellAtStep } satisfies Result,
});

/** A game that records how it was started and ends when the test says so. */
function fakes(onFall: (fall: Fall) => Promise<FallResult>) {
  const games: { setup: GameSetup; end: (e: GameEnd) => void; removed: boolean }[] = [];
  const falls: Fall[] = [];
  const sent: FinishedRun[] = [];
  const positions: number[] = [];
  const done: RoundDone[] = [];
  const deps: RoundDeps = {
    startGame: (_host, setup, onEnd) => {
      const game = { setup, end: onEnd, removed: false };
      games.push(game);
      return () => { game.removed = true; };
    },
    onFall: (fall) => {
      falls.push(fall);
      return onFall(fall);
    },
    submitRun: (run): RunState => {
      sent.push(run);
      return { kind: 'saved', runId: run.runId! };
    },
    reportPosition: (h) => void positions.push(h),
  };
  const plan = (reviveEnabled: boolean, more: Partial<RoundPlan> = {}): RoundPlan => ({ runId, round, config: config(reviveEnabled), pack, ...more });
  return { games, falls, sent, positions, done, deps, plan, onDone: (d: RoundDone) => void done.push(d) };
}

const tick = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));

describe('the round after a fall', () => {
  it('continue: the game goes on from the fall with [fellAtStep, 3, 0], and the run is sent with the same runId and the permit', async () => {
    const f = fakes(async () => ({ kind: 'continue', permit }));
    runRound(host, f.plan(true), f.deps, f.onDone);
    expect(f.games).toHaveLength(1);
    expect(f.games[0]!.setup.resume).toBeUndefined();
    expect(f.games[0]!.setup.reserveInputs).toBe(1);
    expect(f.games[0]!.setup.pack).toBe(pack);

    const inputs: Input[] = [[0, 1, 512], [300, 1, 640]];
    f.games[0]!.end(fell(431, inputs));
    await tick();

    expect(f.falls).toEqual([{ runId, round, config: config(true), inputs, fellAtStep: 431, height: 842 }]);
    expect(f.sent).toHaveLength(0);
    expect(f.games).toHaveLength(2);
    expect(f.games[0]!.removed).toBe(true);
    expect(f.games[1]!.setup.resume).toEqual({ inputs: [[0, 1, 512], [300, 1, 640], [431, 3, 0]], steps: 432 });
    // The one continue is spent: no input slot is held back any more.
    expect(f.games[1]!.setup.reserveInputs ?? 0).toBe(0);

    const all: Input[] = [[0, 1, 512], [300, 1, 640], [431, 3, 0], [500, 1, 100]];
    f.games[1]!.end(fell(900, all, 1200));
    await tick();

    // The second fall of the round does not ask the hall again.
    expect(f.falls).toHaveLength(1);
    expect(f.sent).toEqual([{ round, steps: 901, inputs: all, claim: { height: 1200, hash: '5d41402a' }, runId, permit }]);
    expect(f.done).toHaveLength(1);
    expect(f.done[0]!.runId).toBe(runId);
    expect(f.done[0]!.first).toEqual({ kind: 'saved', runId });
  });

  it('end: the run is sent as it fell, with its runId and without a permit', async () => {
    const f = fakes(async () => ({ kind: 'end' }));
    runRound(host, f.plan(true), f.deps, f.onDone);
    f.games[0]!.end(fell(431, [[0, 1, 512]]));
    await tick();
    expect(f.falls).toHaveLength(1);
    expect(f.games).toHaveLength(1);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.runId).toBe(runId);
    expect('permit' in f.sent[0]!).toBe(false);
    expect(f.done).toHaveLength(1);
  });

  it('a hall that fails counts as "end"', async () => {
    const f = fakes(async () => { throw new Error('hall broke'); });
    runRound(host, f.plan(true), f.deps, f.onDone);
    f.games[0]!.end(fell(10, []));
    await tick();
    expect(f.sent).toHaveLength(1);
    expect('permit' in f.sent[0]!).toBe(false);
  });

  it('reviveEnabled false: the hall is not asked, no input slot is held back, the run is sent at once', () => {
    const f = fakes(async () => ({ kind: 'continue', permit }));
    runRound(host, f.plan(false), f.deps, f.onDone);
    expect(f.games[0]!.setup.reserveInputs ?? 0).toBe(0);
    f.games[0]!.end(fell(431, [[0, 1, 512]]));
    expect(f.falls).toHaveLength(0);
    expect(f.sent).toHaveLength(1);
    expect('permit' in f.sent[0]!).toBe(false);
    expect(f.done).toHaveLength(1);
  });

  it('a run that ends at a limit, not by a fall, does not ask the hall', () => {
    const f = fakes(async () => ({ kind: 'continue', permit }));
    runRound(host, f.plan(true), f.deps, f.onDone);
    f.games[0]!.end({ steps: 36000, inputs: [], end: 'steps', result: { height: 9000, hash: '5d41402a', steps: 36000, alive: true, fellAtStep: null } });
    expect(f.falls).toHaveLength(0);
    expect(f.sent).toHaveLength(1);
  });

  it('a frozen run revived after a refresh: resumes, never asks the hall again, sends its permit', () => {
    const f = fakes(async () => ({ kind: 'continue', permit }));
    const resume = { ...continueFrom([[0, 1, 512]], 431), permit };
    runRound(host, f.plan(true, { resume }), f.deps, f.onDone);
    expect(f.games[0]!.setup.resume).toEqual({ inputs: [[0, 1, 512], [431, 3, 0]], steps: 432 });
    expect(f.games[0]!.setup.reserveInputs ?? 0).toBe(0);
    f.games[0]!.end(fell(700, [[0, 1, 512], [431, 3, 0]]));
    expect(f.falls).toHaveLength(0);
    expect(f.sent[0]!.permit).toEqual(permit);
    expect(f.sent[0]!.runId).toBe(runId);
  });

  it('every frame reports the height', () => {
    const f = fakes(async () => ({ kind: 'end' }));
    runRound(host, f.plan(false), f.deps, f.onDone);
    f.games[0]!.setup.onFrame!({ step: 5, height: 77, alive: true } as View, []);
    expect(f.positions).toEqual([77]);
  });
});

describe("the recruit's mission", () => {
  function mission() {
    const reports: { round: RoundDescriptor; inputs: readonly Input[]; steps: number }[] = [];
    const m: Mission = {
      forNick: 'Kodee-4821',
      report: vi.fn(async (r: RoundDescriptor, inputs: readonly Input[], steps: number) => {
        reports.push({ round: r, inputs, steps });
        return 'ready' as const;
      }),
    };
    return { m, reports };
  }
  const frame = (step: number, alive = true): View => ({ step, height: 100, alive } as View);
  // The game hands the frame its inputs; the cast also lets a test leave them out.
  type Frame = (v: View, inputs?: readonly Input[]) => void;

  it('a recruit who falls after step 900 with revives on reports before its own fall screen is answered', async () => {
    const { m, reports } = mission();
    let answer: (r: FallResult) => void = () => undefined;
    const f = fakes(() => new Promise<FallResult>((ok) => { answer = ok; }));
    runRound(host, f.plan(true, { mission: m }), f.deps, f.onDone);
    f.games[0]!.end(fell(950, [[0, 1, 512], [920, 1, 700]]));
    await tick();
    expect(f.falls).toHaveLength(1);
    expect(reports).toEqual([{ round, inputs: [[0, 1, 512]], steps: 900 }]);
    answer({ kind: 'end' });
    await tick();
    expect(reports).toHaveLength(1);
  });

  it('reports once, at step 900 of a live run, with the inputs before step 900', async () => {
    const { m, reports } = mission();
    const results: string[] = [];
    const f = fakes(async () => ({ kind: 'end' }));
    f.deps.onMission = (r) => void results.push(r);
    runRound(host, f.plan(false, { mission: m }), f.deps, f.onDone);
    const onFrame = f.games[0]!.setup.onFrame as Frame;
    const inputs: Input[] = [[0, 1, 512], [899, 1, 600]];
    onFrame(frame(899), inputs);
    expect(reports).toHaveLength(0);
    onFrame(frame(MISSION_STEPS), inputs);
    onFrame(frame(902), [...inputs, [900, 1, 700]]);
    await tick();
    expect(reports).toEqual([{ round, inputs: [[0, 1, 512], [899, 1, 600]], steps: 900 }]);
    expect(results).toEqual(['ready']);
    // Not again when the round ends.
    f.games[0]!.end(fell(2000, [...inputs, [900, 1, 700]]));
    await tick();
    expect(reports).toHaveLength(1);
  });

  it('a game that does not hand out its inputs: reports when the round ends, if it lived through step 900', async () => {
    const { m, reports } = mission();
    const f = fakes(async () => ({ kind: 'end' }));
    runRound(host, f.plan(false, { mission: m }), f.deps, f.onDone);
    (f.games[0]!.setup.onFrame as Frame)(frame(950));
    expect(reports).toHaveLength(0);
    f.games[0]!.end(fell(1200, [[0, 1, 512], [900, 1, 700], [1100, 1, 300]]));
    await tick();
    expect(reports).toEqual([{ round, inputs: [[0, 1, 512]], steps: 900 }]);
  });

  it('a round that fell before step 900 reports nothing', async () => {
    const { m, reports } = mission();
    const f = fakes(async () => ({ kind: 'end' }));
    runRound(host, f.plan(false, { mission: m }), f.deps, f.onDone);
    (f.games[0]!.setup.onFrame as Frame)(frame(899, false), []);
    f.games[0]!.end(fell(899, [[0, 1, 512]]));
    await tick();
    expect(reports).toHaveLength(0);
  });
});
