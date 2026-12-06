// Point 3: CONTINUE protocol edge cases — wrong steps, second use,
// replay(..., false), live fall -> [k, 3, 0] -> restore(..., k + 1) vs
// replay(..., true), step 0, last step, and two inputs in the same step.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, replay, restore, result, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';
import { botRun } from '../bot';

const PX = 256;
const SHAPE: PackShape = shapeOf({
  pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }],
});
const NORMAL = configFor(2);

/** Runs a live game until the first fall, recording a MOVE every 6 steps including on the fall step if k % 6 === 0. */
function runToFall(round: RoundRef, config: SimConfig, moveOnEveryStep = false): { inputs: Input[]; fellAt: number } {
  const run = createRun(round, SHAPE, config);
  const inputs: Input[] = [];
  for (let k = 0; k < 10000; k += 1) {
    const now: Input[] = [];
    if (moveOnEveryStep || k % 6 === 0) {
      const mv = (k * 41) % 1024;
      now.push([k, 1, mv]);
      inputs.push([k, 1, mv]);
    }
    step(run, now);
    const r = result(run);
    if (!r.alive) return { inputs, fellAt: r.fellAtStep! };
  }
  throw new Error('run did not fall within 10000 steps');
}

describe('adversarial: CONTINUE protocol', () => {
  it('has no effect on any step other than the exact fall step, and ignores non-zero values', () => {
    const round: RoundRef = { seed: 314159, simVersion: 2 };
    const { inputs, fellAt } = runToFall(round, NORMAL);
    const total = fellAt + 400;
    const baseline = replay(round, SHAPE, NORMAL, inputs, total, true);
    expect(baseline.alive).toBe(false);
    expect(baseline.fellAtStep).toBe(fellAt);

    // Non-fall steps: 0, mid-grace, fellAt - 1, fellAt + 1, fellAt + 100.
    for (const wrongStep of [0, 450, fellAt - 1, fellAt + 1, fellAt + 100]) {
      const augmented = [...inputs, [wrongStep, 3, 0] as const].sort((a, b) => a[0] - b[0]);
      expect(replay(round, SHAPE, NORMAL, augmented, total, true), `CONTINUE at step ${wrongStep} should do nothing`)
        .toEqual(baseline);
    }

    // Wrong value (value != 0) on the exact fall step must also do nothing.
    for (const badVal of [1, -1, 2, 100]) {
      const augmented = [...inputs, [fellAt, 3, badVal] as const].sort((a, b) => a[0] - b[0]);
      expect(replay(round, SHAPE, NORMAL, augmented, total, true), `CONTINUE with value ${badVal} at fall step should do nothing`)
        .toEqual(baseline);
    }
  });

  it('second CONTINUE at the second fall step has no effect', () => {
    const round: RoundRef = { seed: 271828, simVersion: 2 };
    const { inputs, fellAt: k1 } = runToFall(round, NORMAL);
    const afterFirst = [...inputs, [k1, 3, 0] as const].sort((a, b) => a[0] - b[0]);

    // Continue stepping after the first revive until the second fall.
    const r1 = replay(round, SHAPE, NORMAL, afterFirst, 10000, true);
    expect(r1.alive).toBe(false);
    const k2 = r1.fellAtStep!;
    expect(k2).toBeGreaterThan(k1);

    // Injecting a second CONTINUE at k2 must produce the exact same result as without it.
    const withSecond = [...afterFirst, [k2, 3, 0] as const];
    const r2 = replay(round, SHAPE, NORMAL, withSecond, 10000, true);
    expect(r2).toEqual(r1);
    expect(r2.alive).toBe(false);
    expect(r2.fellAtStep).toBe(k2);
  });

  it('replay(..., false) ends at the fall step and ignores all later inputs including MOVE, POWER, and CONTINUE', () => {
    const round: RoundRef = { seed: 112233, simVersion: 2 };
    const { inputs, fellAt } = runToFall(round, NORMAL);
    const fullInputs: Input[] = ([
      ...inputs,
      [fellAt, 3, 0] as const,
      [fellAt + 6, 1, 100] as const,
      [fellAt + 12, 1, 900] as const,
      [fellAt + 18, 2, 1] as const,
      [fellAt + 24, 3, 0] as const,
    ] satisfies Input[]).sort((a, b) => a[0] - b[0]);

    const denied = replay(round, SHAPE, NORMAL, fullInputs, fellAt + 500, false);
    const noCont = replay(round, SHAPE, NORMAL, inputs, fellAt + 500, true);
    expect(denied.alive).toBe(false);
    expect(denied.fellAtStep).toBe(fellAt);
    expect(denied.height).toBe(noCont.height);
    expect(denied.hash).toBe(noCont.hash);

    // Height must equal the height right at the moment of the fall (not after).
    const atFall = replay(round, SHAPE, NORMAL, inputs, fellAt + 1, false);
    expect(denied.height).toBe(atFall.height);
  });

  it('live fall -> append [k, 3, 0] -> restore(..., k + 1) -> continue stepping matches replay(..., true), even when step k already has a MOVE', () => {
    // moveOnEveryStep = true guarantees step k already has a MOVE input before we append [k, 3, 0].
    const round: RoundRef = { seed: 556677, simVersion: 2 };
    const { inputs, fellAt } = runToFall(round, NORMAL, true);
    expect(inputs.some((x) => x[0] === fellAt && x[1] === 1)).toBe(true);

    const revivedInputs: Input[] = [...inputs, [fellAt, 3, 0]];
    const run = restore(round, SHAPE, NORMAL, revivedInputs, fellAt + 1);
    const v0 = view(run);
    expect(v0.alive).toBe(true);
    expect(v0.continueUsed).toBe(true);
    expect(v0.graceLeft).toBe(420); // lead, 2026-12-06: continue graceMs 7000 by Luka (was 2000)
    expect(result(run).fellAtStep).toBeNull();
    expect(v0.platforms.some((p) => p.kind === 'continue' && p.w === 200 * PX && p.y === v0.y)).toBe(true);
    expect(v0.swarm!.y).toBe(v0.bestY - 320 * PX);

    // Step another 1200 steps with new moves after restore.
    const extra: Input[] = [];
    for (let k = fellAt + 1; k < fellAt + 1 + 1200; k += 1) {
      const now: Input[] = [];
      if (k % 6 === 0) {
        const inp: Input = [k, 1, (k * 73) % 1024];
        now.push(inp);
        extra.push(inp);
      }
      step(run, now);
    }

    const allInputs = [...revivedInputs, ...extra];
    const replayed = replay(round, SHAPE, NORMAL, allInputs, fellAt + 1 + 1200, true);
    expect(result(run)).toEqual(replayed);
  });

  it('CONTINUE at step 0: no effect when alive on step 0, revives when fall occurs on step 0', () => {
    const round: RoundRef = { seed: 99999, simVersion: 2 };
    // Normal config: step 0 cannot fall -> [0, 3, 0] does nothing.
    expect(replay(round, SHAPE, NORMAL, [[0, 3, 0]], 300, true))
      .toEqual(replay(round, SHAPE, NORMAL, [], 300, true));

    // Probe config where swarm starts at step 0 at Kodee's height (leash 0, no grace) -> falls at step 0.
    const instantSwarm: SimConfig = { ...NORMAL, graceMs: 0, swarmStartMs: 0, swarmLeashPx: 0 };
    const diedAt0 = replay(round, SHAPE, instantSwarm, [], 1, true);
    expect(diedAt0.alive).toBe(false);
    expect(diedAt0.fellAtStep).toBe(0);

    // With [0, 3, 0] and canContinue = true -> revived at step 0, alive after step 0.
    const revivedAt0 = replay(round, SHAPE, instantSwarm, [[0, 3, 0]], 1, true);
    expect(revivedAt0.alive).toBe(true);
    expect(revivedAt0.fellAtStep).toBeNull();
    expect(revivedAt0.steps).toBe(1);

    // restore(..., 1) matches replay(..., 1, true) and keeps swarm grace for 120 steps.
    const run = restore(round, SHAPE, instantSwarm, [[0, 3, 0]], 1);
    expect(result(run)).toEqual(revivedAt0);
    expect(view(run).continueUsed).toBe(true);
    expect(view(run).graceLeft).toBe(420); // lead, 2026-12-06: continue graceMs 7000 by Luka (was 2000)

    // With canContinue = false -> still dead at step 0.
    const deniedAt0 = replay(round, SHAPE, instantSwarm, [[0, 3, 0]], 1, false);
    expect(deniedAt0).toEqual(diedAt0);
  });

  it('CONTINUE on the last step (steps - 1): works when last step is the fall step, no-op otherwise', () => {
    const round: RoundRef = { seed: 44444, simVersion: 2 };
    const { inputs, fellAt } = runToFall(round, NORMAL);

    // Last step IS the fall step (steps = fellAt + 1).
    const withLast = [...inputs, [fellAt, 3, 0] as const].sort((a, b) => a[0] - b[0]);
    const allowed = replay(round, SHAPE, NORMAL, withLast, fellAt + 1, true);
    expect(allowed.alive).toBe(true);
    expect(allowed.fellAtStep).toBeNull();
    expect(allowed.steps).toBe(fellAt + 1);

    const denied = replay(round, SHAPE, NORMAL, withLast, fellAt + 1, false);
    expect(denied.alive).toBe(false);
    expect(denied.fellAtStep).toBe(fellAt);
    expect(denied.steps).toBe(fellAt + 1);

    // Last step is NOT a fall step (steps = 300, fellAt > 900).
    const earlyInputs = inputs.filter((x) => x[0] < 300);
    expect(replay(round, SHAPE, NORMAL, [...earlyInputs, [299, 3, 0]], 300, true))
      .toEqual(replay(round, SHAPE, NORMAL, earlyInputs, 300, true));
  });

  it('two inputs in the same step: MOVE+CONTINUE, CONTINUE+MOVE, two CONTINUEs, two MOVEs, POWER+CONTINUE', () => {
    const round: RoundRef = { seed: 77777, simVersion: 2 };
    const { inputs, fellAt } = runToFall(round, NORMAL);
    const beforeFall = inputs.filter((x) => x[0] < fellAt);

    // MOVE + CONTINUE vs CONTINUE + MOVE on the fall step must give identical results
    // because MOVE runs before physics and CONTINUE runs after physics.
    const moveThenCont: Input[] = [...beforeFall, [fellAt, 1, 900], [fellAt, 3, 0]];
    const contThenMove: Input[] = [...beforeFall, [fellAt, 3, 0], [fellAt, 1, 900]];
    const rMC = replay(round, SHAPE, NORMAL, moveThenCont, fellAt + 300, true);
    const rCM = replay(round, SHAPE, NORMAL, contThenMove, fellAt + 300, true);
    expect(rMC).toEqual(rCM);

    // Two CONTINUEs in the same fall step must apply only once (one continue platform, one continue event).
    const doubleCont: Input[] = [...beforeFall, [fellAt, 3, 0], [fellAt, 3, 0]];
    const singleCont: Input[] = [...beforeFall, [fellAt, 3, 0]];
    expect(replay(round, SHAPE, NORMAL, doubleCont, fellAt + 300, true))
      .toEqual(replay(round, SHAPE, NORMAL, singleCont, fellAt + 300, true));
    const runDouble = restore(round, SHAPE, NORMAL, doubleCont, fellAt + 1);
    const vDouble = view(runDouble);
    expect(vDouble.platforms.filter((p) => p.kind === 'continue').length).toBe(1);
    expect(vDouble.events.filter((e) => e.kind === 'continue').length).toBe(1);

    // Two MOVEs in the same step: the later one in the array wins (ugovor §4).
    const twoMoves: Input[] = [[10, 1, 0], [10, 1, 1023]];
    const secondOnly: Input[] = [[10, 1, 1023]];
    expect(replay(round, SHAPE, NORMAL, twoMoves, 200, true))
      .toEqual(replay(round, SHAPE, NORMAL, secondOnly, 200, true));

    // POWER + CONTINUE on the same fall step: matches between restore and replay.
    const powerAndCont: Input[] = [...beforeFall, [fellAt, 2, 1], [fellAt, 3, 0]];
    const rPC = replay(round, SHAPE, NORMAL, powerAndCont, fellAt + 300, true);
    const runPC = restore(round, SHAPE, NORMAL, powerAndCont, fellAt + 1);
    for (let k = fellAt + 1; k < fellAt + 300; k += 1) step(runPC, []);
    expect(result(runPC)).toEqual(rPC);
  });

  it('CONTINUE during active Air still matches between restore and replay', () => {
    // Use Normal with faster swarm so the player can trigger Air and then get caught by swarm or fall during Air.
    const fastSwarm: SimConfig = { ...NORMAL, swarmStartMs: 1000, swarmStartSpeed: 180, swarmSpeedStepUp: 30 };
    const round: RoundRef = { seed: 60606, simVersion: 2 };
    const b = botRun(round, SHAPE, fastSwarm, 15000, { pick: 'right', air: true });
    if (b.result.fellAtStep !== null) {
      const f = b.result.fellAtStep;
      const withCont: Input[] = ([...b.inputs, [f, 3, 0] as const] satisfies Input[]).sort((a, b) => a[0] - b[0]);
      const r1 = replay(round, SHAPE, fastSwarm, withCont, f + 600, true);
      const run = restore(round, SHAPE, fastSwarm, withCont, f + 1);
      for (let k = f + 1; k < f + 600; k += 1) step(run, []);
      expect(result(run)).toEqual(r1);
    }
  });
});
