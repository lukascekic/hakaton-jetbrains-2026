// Skeleton tests (task 04, phase 0). The golden recorded run is in
// golden.test.ts, the runs at the contract limits in bounds.test.ts.
import { describe, expect, it } from 'vitest';
import { configFor, createRun, replay, restore, result, shapeOf, step, view, type Input } from '../src/index';
import { botRun } from './bot';

const round = { seed: 1830492211, simVersion: 1 };
const shape = shapeOf({ pairs: [{ traps: [{}] }] });
const config = configFor(2);

/** Steers left and right every 6 steps for n steps, like a recorder would. */
function weave(n: number): Input[] {
  const out: Input[] = [];
  for (let k = 0; k < n; k += 6) out.push([k, 1, (k * 37) % 1024]);
  return out;
}

describe('sim', () => {
  it('replay is deterministic', () => {
    const inputs = weave(3000);
    expect(replay(round, shape, config, inputs, 3000, false)).toEqual(replay(round, shape, config, inputs, 3000, false));
  });

  it('stepping one by one gives the same result as replay', () => {
    const inputs = weave(1200);
    const run = createRun(round, shape, config);
    let i = 0;
    for (let k = 0; k < 1200; k += 1) {
      const now: Input[] = [];
      while (i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
      step(run, now);
    }
    expect(result(run)).toEqual(replay(round, shape, config, inputs, 1200, false));
  });

  it('restore continues to the same end', () => {
    const inputs = weave(1800);
    const half = restore(round, shape, config, inputs, 900);
    let i = inputs.findIndex((x) => x[0] >= 900);
    for (let k = 900; k < 1800; k += 1) {
      const now: Input[] = [];
      while (i >= 0 && i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
      step(half, now);
    }
    expect(result(half)).toEqual(replay(round, shape, config, inputs, 1800, false));
  });

  it('a steering player climbs, and one changed input changes the outcome', () => {
    const { inputs, steps } = botRun(round, shape, config, 3000);
    const played = replay(round, shape, config, inputs, steps, false);
    expect(played.height).toBeGreaterThan(300);
    const j = inputs.length >> 1;
    const changed = inputs.map((x, i) => (i === j ? [x[0], x[1], (x[2] + 512) % 1024] as const : x));
    expect(replay(round, shape, config, changed, steps, false).hash).not.toBe(played.hash);
  });

  it('falling deeper than deathDepth below the best height ends the run', () => {
    const shallow = { ...config, deathDepth: 2560 };
    const r = replay(round, shape, shallow, [], 600, false);
    expect(r.alive).toBe(false);
    expect(r.fellAtStep).not.toBeNull();
    expect(r.steps).toBe(600);
    expect(view(createRun(round, shape, config)).height).toBe(0);
  });
});
