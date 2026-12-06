// The golden recorded run (order 04-1). One fixed run is replayed step by step
// and its hashes are written down: every 600 steps, at the end, and before and
// after the first landing on a platform. sim/test/golden.test.ts compares a
// fresh replay with sim/test/golden.json; client/src/check.ts shows the same
// comparison in a browser.
import { createRun, result, step, view, type Input, type PackShape, type Result, type RoundRef, type SimConfig } from '../src/index';

export const CHECKPOINT_EVERY = 600;

export interface Golden {
  simVersion: number;
  round: RoundRef;
  shape: PackShape;
  config: SimConfig;
  steps: number;
  inputs: Input[];
  checkpoints: { step: number; hash: string }[];
  landing: { step: number; before: string; after: string };
  result: Result;
}

export interface Measured {
  checkpoints: { step: number; hash: string }[];
  landing: { step: number; before: string; after: string } | null;
  result: Result;
}

/** Replays the run one step at a time and takes the hashes the golden file keeps. */
export function measure(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number): Measured {
  const run = createRun(round, shape, config);
  const checkpoints: { step: number; hash: string }[] = [];
  let landing: Measured['landing'] = null;
  let i = 0;
  const now: Input[] = [];
  for (let k = 0; k < steps; k += 1) {
    now.length = 0;
    while (i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
    const before = result(run).hash;
    const yBefore = view(run).y;
    step(run, now);
    const v = view(run);
    if (landing === null && v.y > 0 && v.y < yBefore && v.platforms.some((p) => p.y === v.y)) {
      landing = { step: k, before, after: result(run).hash };
    }
    if ((k + 1) % CHECKPOINT_EVERY === 0 || k + 1 === steps) checkpoints.push({ step: k + 1, hash: result(run).hash });
  }
  return { checkpoints, landing, result: result(run) };
}
