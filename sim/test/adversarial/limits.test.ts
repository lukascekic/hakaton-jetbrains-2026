// Point 8: Contract limits — 36000 steps and 6000 inputs without exception
// and fast enough that a single 36000-step run completes under 1 s in Node.
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, maxHeight, replay, restore, result, shapeOf, step,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';

const MAX_STEPS = 36000;
const MAX_INPUTS = 6000;
const SHAPE: PackShape = shapeOf({
  pairs: Array.from({ length: 20 }, (_, i) => ({ traps: i % 2 === 0 ? [{}] : [{}, {}] })),
});

describe('adversarial: contract limits and performance', () => {
  it('handles 36000 steps and 6000 mixed inputs (MOVE, POWER, CONTINUE, first and last step) without exception and matches across paths', () => {
    const cfg: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 20261206, simVersion: 2 };

    // Build exactly 6000 inputs spanning step 0 to step 35999, mixing MOVE, POWER (1 and non-1), and CONTINUE.
    const inputs: Input[] = [];
    for (let i = 0; i < MAX_INPUTS; i += 1) {
      const k = i === MAX_INPUTS - 1 ? MAX_STEPS - 1 : i * 6;
      if (i % 50 === 17) inputs.push([k, 2, i % 100 === 17 ? 1 : 9]);
      else if (i % 500 === 250) inputs.push([k, 3, 0]);
      else inputs.push([k, 1, (i * 131) % 1024]);
    }
    expect(inputs.length).toBe(MAX_INPUTS);
    expect(inputs[0]![0]).toBe(0);
    expect(inputs[inputs.length - 1]![0]).toBe(MAX_STEPS - 1);

    const rReplay = replay(round, SHAPE, cfg, inputs, MAX_STEPS, true);
    expect(rReplay.steps).toBe(MAX_STEPS);
    expect(rReplay.height).toBeLessThanOrEqual(maxHeight(MAX_STEPS, cfg));
    expect(rReplay.hash).toMatch(/^[0-9a-f]{8}$/);

    // Step-by-step and mid-run restore must match replay exactly.
    const mid = 18000;
    const restored = restore(round, SHAPE, cfg, inputs, mid);
    let idx = inputs.findIndex((x) => x[0] >= mid);
    for (let k = mid; k < MAX_STEPS; k += 1) {
      const now: Input[] = [];
      while (idx >= 0 && idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
      step(restored, now);
    }
    expect(result(restored)).toEqual(rReplay);
  });

  it('a single 36000-step run with 6000 inputs runs in under 1 s in Node (replay and step-by-step)', () => {
    const cfg: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 36000, simVersion: 2 };

    // Build 6000 inputs with active steering + periodic POWER(1) so platforms, gates, and Air all run.
    const inputs: Input[] = [];
    for (let i = 0; i < MAX_INPUTS; i += 1) {
      const k = i * 6;
      if (i % 60 === 30) inputs.push([k, 2, 1]);
      else inputs.push([k, 1, (i * 73) % 1024]);
    }

    // Warm up JIT with a short run so measurement reflects steady-state Node replay speed.
    replay(round, SHAPE, cfg, inputs.slice(0, 100), 600, true);

    const t0 = performance.now();
    const r = replay(round, SHAPE, cfg, inputs, MAX_STEPS, true);
    const replayMs = performance.now() - t0;
    expect(r.steps).toBe(MAX_STEPS);
    expect(replayMs, `replay(36000) took ${replayMs.toFixed(1)} ms (>= 1000 ms)`).toBeLessThan(1000);

    // Also measure step-by-step with createRun + step (live phone loop).
    const t1 = performance.now();
    const run = createRun(round, SHAPE, cfg);
    let idx = 0;
    for (let k = 0; k < MAX_STEPS; k += 1) {
      const now: Input[] = [];
      while (idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
      step(run, now);
    }
    const stepMs = performance.now() - t1;
    expect(result(run)).toEqual(r);
    expect(stepMs, `createRun+step(36000) took ${stepMs.toFixed(1)} ms (>= 1000 ms)`).toBeLessThan(1000);
  });
});
