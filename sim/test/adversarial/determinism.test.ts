// Point 1: Same result on every path (replay, restore + step, step-by-step)
// across many seeds, all three difficulties, and random mixes of MOVE, POWER
// (valid and invalid values), and CONTINUE (on valid and invalid steps).
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, replay, restore, result, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';

const DIFFICULTIES = [1, 2, 3] as const;
const SHAPE: PackShape = shapeOf({
  pairs: [
    { traps: [{}] },
    { traps: [{}, {}] },
    { traps: [{}, {}] },
    { traps: [{}] },
    { traps: [{}, {}] },
    { traps: [{}] },
  ],
});

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function stepRange(run: ReturnType<typeof createRun>, inputs: readonly Input[], from: number, to: number, callView: boolean): void {
  let i = 0;
  while (i < inputs.length && inputs[i]![0] < from) i += 1;
  for (let k = from; k < to; k += 1) {
    const now: Input[] = [];
    while (i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
    step(run, now);
    if (callView) view(run);
  }
}

/**
 * Generates an adversarial input stream that exercises MOVE, POWER (1 and
 * non-1 values), and CONTINUE (both on arbitrary steps and on the actual first
 * fall step so revive paths are covered too).
 */
function buildAdversarialInputs(round: RoundRef, config: SimConfig, totalSteps: number, rngSeed: number): Input[] {
  const rand = mulberry32(rngSeed);
  const run = createRun(round, SHAPE, config);
  const inputs: Input[] = [];
  const powerValues = [1, 0, -1, 2, 3, 7, 99, 1023];
  let injectedRevive = false;

  for (let k = 0; k < totalSteps; k += 1) {
    const v = view(run);
    const now: Input[] = [];

    if (k % 6 === 0 && rand() % 100 < 85) {
      // Sometimes steer toward a live platform so runs actually climb and hit gates/Air.
      const live = v.platforms.filter((p) => !p.gone && p.kind !== 'fake' && p.y > v.y);
      let moveVal: number;
      if (live.length > 0 && rand() % 100 < 75) {
        const p = live[rand() % Math.min(live.length, 3)]!;
        moveVal = Math.max(0, Math.min(1023, Math.round((p.x + (p.w >> 1)) / 90)));
      } else {
        moveVal = rand() % 1024;
      }
      now.push([k, 1, moveVal]);
    }

    if (rand() % 100 < 4) {
      const val = v.air.charge >= v.air.need && rand() % 2 === 0 ? 1 : powerValues[rand() % powerValues.length]!;
      now.push([k, 2, val]);
    }

    // Spurious CONTINUE on non-fall steps (and occasional wrong values).
    if (rand() % 1000 < 3) {
      now.push([k, 3, rand() % 4 === 0 ? 1 : 0]);
    }

    for (const inp of now) inputs.push(inp);
    step(run, now);

    // If the run just fell for the first time, inject a real CONTINUE at step k
    // on half the seeds by rewinding via restore so we continue generating live inputs.
    const r = result(run);
    if (!r.alive && r.fellAtStep === k && !injectedRevive && rngSeed % 2 === 0) {
      injectedRevive = true;
      inputs.push([k, 3, 0]);
      const revived = restore(round, SHAPE, config, inputs, k + 1);
      // Finish generating remaining moves against the revived run.
      for (let m = k + 1; m < totalSteps; m += 1) {
        const vm = view(revived);
        const mNow: Input[] = [];
        if (m % 6 === 0 && rand() % 100 < 80) {
          const live = vm.platforms.filter((p) => !p.gone && p.kind !== 'fake' && p.y > vm.y);
          const mv = live.length > 0 && rand() % 2 === 0
            ? Math.max(0, Math.min(1023, Math.round((live[0]!.x + (live[0]!.w >> 1)) / 90)))
            : rand() % 1024;
          mNow.push([m, 1, mv]);
        }
        if (rand() % 100 < 4) mNow.push([m, 2, powerValues[rand() % powerValues.length]!]);
        if (rand() % 500 < 2) mNow.push([m, 3, 0]);
        for (const inp of mNow) inputs.push(inp);
        step(revived, mNow);
      }
      break;
    }
  }
  return inputs;
}

describe('adversarial: determinism across all execution paths', () => {
  it('replay, restore at random steps + step, and step-by-step produce identical Result across 36 seeds and all 3 difficulties', () => {
    let checked = 0;
    let sawContinue = 0;
    let sawAir = 0;

    for (const diff of DIFFICULTIES) {
      const config = configFor(diff);
      for (let i = 1; i <= 12; i += 1) {
        const seed = Math.imul(diff * 1000 + i, 2654435761) | 0;
        const round: RoundRef = { seed, simVersion: 2 };
        const rand = mulberry32(seed ^ 0x13579bdf);
        const totalSteps = 1800 + (rand() % 3600);
        const inputs = buildAdversarialInputs(round, config, totalSteps, seed ^ 0x2468ace0);

        const replayed = replay(round, SHAPE, config, inputs, totalSteps, true);

        // Path 2: step-by-step without calling view()
        const stepRun = createRun(round, SHAPE, config);
        stepRange(stepRun, inputs, 0, totalSteps, false);
        const stepped = result(stepRun);
        expect(stepped, `step-by-step mismatch (diff=${diff}, seed=${seed})`).toEqual(replayed);

        // Path 3: step-by-step calling view() every step (must not mutate state)
        const viewRun = createRun(round, SHAPE, config);
        let runUsedContinue = false;
        let runUsedAir = false;
        let idx = 0;
        for (let k = 0; k < totalSteps; k += 1) {
          const now: Input[] = [];
          while (idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
          step(viewRun, now);
          const v = view(viewRun);
          if (v.continueUsed) runUsedContinue = true;
          if (v.air.activeSteps > 0) runUsedAir = true;
        }
        if (runUsedContinue) sawContinue += 1;
        if (runUsedAir) sawAir += 1;
        expect(result(viewRun), `view-every-step mismatch (diff=${diff}, seed=${seed})`).toEqual(replayed);

        // Path 4: restore at 3 distinct random split points (including 0 and totalSteps)
        const splits = [0, 1 + (rand() % (totalSteps - 1)), totalSteps];
        for (const split of splits) {
          const restored = restore(round, SHAPE, config, inputs, split);
          stepRange(restored, inputs, split, totalSteps, false);
          expect(result(restored), `restore(${split}) mismatch (diff=${diff}, seed=${seed})`).toEqual(replayed);
        }

        checked += 1;
      }
    }

    expect(checked).toBe(36);
    expect(sawContinue).toBeGreaterThan(5);
    expect(sawAir).toBeGreaterThan(0);
  }, 60000);

  it('mutating arrays returned by view() does not affect subsequent steps or hash', () => {
    const config = configFor(2);
    const round: RoundRef = { seed: 424242, simVersion: 2 };
    const inputs: Input[] = [];
    for (let k = 0; k < 1200; k += 6) inputs.push([k, 1, (k * 53) % 1024]);

    const clean = replay(round, SHAPE, config, inputs, 1200, true);
    const run = createRun(round, SHAPE, config);
    let idx = 0;
    for (let k = 0; k < 1200; k += 1) {
      const now: Input[] = [];
      while (idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
      step(run, now);
      const v = view(run);
      // Try mutating the view arrays returned to the caller.
      (v.platforms as unknown[]).length = 0;
      (v.gateRows as unknown[]).length = 0;
      (v.events as unknown[]).length = 0;
      (v.gateLog as unknown[]).length = 0;
    }
    expect(result(run)).toEqual(clean);
  });
});
