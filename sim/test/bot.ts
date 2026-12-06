// A deterministic player for tests: every 6 steps it steers toward the lowest
// platform above its feet, the way a recorder would write MOVE inputs.
import { createRun, step, view, type Input, type PackShape, type RoundRef, type SimConfig } from '../src/index';

export function botRun(round: RoundRef, shape: PackShape, config: SimConfig, maxSteps: number): { inputs: Input[]; steps: number } {
  const run = createRun(round, shape, config);
  const inputs: Input[] = [];
  let k = 0;
  let lastLand = 0;
  for (; k < maxSteps; k += 1) {
    const v = view(run);
    if (!v.alive) break;
    if (v.platforms.some((p) => p.y === v.y)) lastLand = v.y;
    const now: Input[] = [];
    if (k % 6 === 0) {
      const target = v.platforms.find((p) => p.y > lastLand) ?? v.platforms[v.platforms.length - 1]!;
      const move = Math.max(0, Math.min(1023, Math.round((target.x + (target.w >> 1)) / 90)));
      const input: Input = [k, 1, move];
      now.push(input);
      inputs.push(input);
    }
    step(run, now);
  }
  return { inputs, steps: k };
}
