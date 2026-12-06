// Point 2: No run — including gate launches, Air stairs, and CONTINUE — ever
// exceeds maxHeight(steps, config), checked at every step and across all
// difficulties and extreme valid configs.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, maxHeight, replay, restore, result, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';
import { botRun } from '../bot';

const SHAPE: PackShape = shapeOf({
  pairs: [
    { traps: [{}, {}] },
    { traps: [{}] },
    { traps: [{}, {}] },
    { traps: [{}, {}] },
  ],
});

describe('adversarial: maxHeight upper bound', () => {
  it('height never exceeds maxHeight(step, config) at ANY step across all 3 difficulties with launches, Air, and CONTINUE', () => {
    let sawLaunch = 0;
    let sawAir = 0;
    let sawContinue = 0;

    for (const diff of [1, 2, 3] as const) {
      const config = configFor(diff);
      for (let i = 1; i <= 15; i += 1) {
        const round: RoundRef = { seed: Math.imul(diff * 100 + i, 7919) | 0, simVersion: 2 };
        const b = botRun(round, SHAPE, config, 12000, { pick: 'right', air: true, seed: i });

        // Check at every single step of the live run.
        const run = createRun(round, SHAPE, config);
        expect(view(run).height).toBeLessThanOrEqual(maxHeight(0, config));
        let idx = 0;
        for (let k = 0; k < b.steps; k += 1) {
          const now: Input[] = [];
          while (idx < b.inputs.length && b.inputs[idx]![0] === k) now.push(b.inputs[idx++]!);
          step(run, now);
          const v = view(run);
          if (v.events.some((e) => e.kind === 'launch')) sawLaunch += 1;
          if (v.events.some((e) => e.kind === 'airStart')) sawAir += 1;
          expect(v.height, `height exceeded maxHeight at step ${k + 1} (diff=${diff}, seed=${round.seed})`)
            .toBeLessThanOrEqual(maxHeight(k + 1, config));
        }

        // If the run fell, revive it with CONTINUE and climb aggressively for another 1800 steps.
        if (b.result.fellAtStep !== null) {
          const f = b.result.fellAtStep;
          const withCont: Input[] = [...b.inputs, [f, 3, 0]];
          const revived = restore(round, SHAPE, config, withCont, f + 1);
          expect(view(revived).alive).toBe(true);
          sawContinue += 1;

          for (let k = f + 1; k < f + 1800; k += 1) {
            const v = view(revived);
            if (!v.alive) break;
            const now: Input[] = [];
            if (k % 6 === 0) {
              const live = v.platforms.filter((p) => !p.gone && p.kind !== 'fake' && p.y > v.y);
              if (live.length > 0) {
                const target = live[0]!.x + (live[0]!.w >> 1);
                now.push([k, 1, Math.max(0, Math.min(1023, Math.round(target / 90)))]);
              }
            }
            if (v.air.activeSteps === 0 && v.air.charge >= v.air.need) now.push([k, 2, 1]);
            step(revived, now);
            const after = view(revived);
            expect(after.height, `post-CONTINUE height exceeded maxHeight at step ${k + 1}`)
              .toBeLessThanOrEqual(maxHeight(k + 1, config));
          }
        }
      }
    }

    expect(sawLaunch).toBeGreaterThan(20);
    expect(sawAir).toBeGreaterThan(10);
    expect(sawContinue).toBeGreaterThan(10);
  }, 90000);

  it('maxHeight holds on no-swarm long climb (12000 steps) and under extreme speed/line configs', () => {
    const configs: SimConfig[] = [
      { ...configFor(2), swarmStartMs: 700000 },
      // High launch speed and tiny linePx = 1
      { ...configFor(2), swarmStartMs: 700000, gatesLaunchSpeed: 2400, airStairJumpSpeed: 1800, worldLinePx: 1 },
      // Speed whose units per step has non-zero fractional subpixels (1275 * 64 / 15 = 5440 = 21*256 + 64)
      { ...configFor(2), swarmStartMs: 700000, gatesLaunchSpeed: 1275, kodeeJumpSpeed: 735, airStairJumpSpeed: 915 },
      // Very low gravity so Kodee stays near peak upward speed longer
      { ...configFor(2), swarmStartMs: 700000, kodeeGravity: 225 },
    ];

    for (const cfg of configs) {
      const round: RoundRef = { seed: 987654321, simVersion: 2 };
      const b = botRun(round, SHAPE, cfg, 6000, { pick: 'right', air: true });
      const r = replay(round, SHAPE, cfg, b.inputs, b.steps, true);
      expect(r.height).toBeLessThanOrEqual(maxHeight(b.steps, cfg));
      expect(maxHeight(0, cfg)).toBeGreaterThanOrEqual(0);
      expect(maxHeight(36000, cfg)).toBeGreaterThanOrEqual(maxHeight(6000, cfg));
    }
  }, 60000);
});
