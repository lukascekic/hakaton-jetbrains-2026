// Runs at the contract limits (ugovor, section 1): 36000 steps alive, 36000
// inputs (contract v4), inputs on the first and the last step, restore in the middle. The
// limits are checked with probe settings without the swarm (it would end any
// run long before 36000 steps); on configFor(2) the swarm ends the round.
import { MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS } from '@hakaton/contract';
import { describe, expect, it } from 'vitest';
import { configFor, createRun, maxHeight, replay, restore, result, shapeOf, step, type Input, type Run } from '../src/index';
import { botRun } from './bot';

const round = { seed: 1830492211, simVersion: 2 };
const shape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }] });
const config = { ...configFor(2), swarmStartMs: 700000 };
const full = botRun(round, shape, config, MAX_STEPS);

function stepFrom(run: Run, inputs: readonly Input[], from: number, to: number): void {
  let i = inputs.findIndex((x) => x[0] >= from);
  if (i < 0) i = inputs.length;
  for (let k = from; k < to; k += 1) {
    const now: Input[] = [];
    while (i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
    step(run, now);
  }
}

describe('runs at the limits', () => {
  it('a run of 36000 steps ends alive', () => {
    expect(full.steps).toBe(MAX_STEPS);
    const r = replay(round, shape, config, full.inputs, full.steps, false);
    expect(r).toMatchObject({ steps: MAX_STEPS, alive: true, fellAtStep: null });
    expect(r.height).toBeGreaterThan(0);
    expect(r.height).toBeLessThanOrEqual(maxHeight(MAX_STEPS, config));
  });

  it('a run of MAX_INPUTS inputs, one MOVE every MOVE_EVERY_STEPS steps, replays every one of them', () => {
    // Contract v4: a MOVE on every step, 36000 of them in a run of 36000 steps.
    // The bot's target repeated on every step keeps Kodee alive to the end, so
    // the last input still matters.
    const dense: Input[] = [];
    let target = 512;
    let i = 0;
    for (let k = 0; dense.length < MAX_INPUTS && k < MAX_STEPS; k += MOVE_EVERY_STEPS) {
      while (i < full.inputs.length && full.inputs[i]![0] <= k) target = full.inputs[i++]![2];
      dense.push([k, 1, target]);
    }
    expect(dense.length).toBe(MAX_INPUTS);
    const played = replay(round, shape, config, dense, MAX_STEPS, false);
    expect(played).toMatchObject({ steps: MAX_STEPS, alive: true });
    const last = dense.length - 1;
    const changed = dense.map((x, i) => (i === last ? [x[0], x[1], (x[2] + 512) % 1024] as const : x));
    expect(replay(round, shape, config, changed, MAX_STEPS, false).hash).not.toBe(played.hash);
  });

  it('an input on step 0 and on step steps - 1 both count', () => {
    const steps = 600;
    const none = replay(round, shape, config, [], steps, false);
    const first = replay(round, shape, config, [[0, 1, 0]], steps, false);
    const lastOnly = replay(round, shape, config, [[steps - 1, 1, 1023]], steps, false);
    const both = replay(round, shape, config, [[0, 1, 0], [steps - 1, 1, 1023]], steps, false);
    expect(first.hash).not.toBe(none.hash);
    expect(lastOnly.hash).not.toBe(none.hash);
    expect(both.hash).not.toBe(first.hash);
    expect(both.steps).toBe(steps);

    const run = createRun(round, shape, config);
    stepFrom(run, [[0, 1, 0], [steps - 1, 1, 1023]], 0, steps);
    expect(result(run)).toEqual(both);
  });

  it('on configFor(2) the swarm ends a run: an idle player within 30 s, a perfect one within 180 s', () => {
    const normal = configFor(2);
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = { seed, simVersion: 2 };
      const idle = botRun(r, shape, normal, MAX_STEPS, { idle: true });
      expect(idle.result.alive).toBe(false);
      expect(idle.steps).toBeLessThanOrEqual(30 * 60);
      const right = botRun(r, shape, normal, MAX_STEPS);
      expect(right.result.alive).toBe(false);
      expect(right.steps).toBeLessThanOrEqual(180 * 60);
      expect(right.steps).toBeGreaterThan(60 * 60);
    }
  });

  it('restore in the middle of a full run gives the same end', () => {
    const mid = MAX_STEPS >> 1;
    const run = restore(round, shape, config, full.inputs, mid);
    expect(result(run).steps).toBe(mid);
    stepFrom(run, full.inputs, mid, full.steps);
    expect(result(run)).toEqual(replay(round, shape, config, full.inputs, full.steps, false));
  });
});
