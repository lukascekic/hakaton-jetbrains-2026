// Point 4: POWER / Air adversarial tests — before charge, non-1 values,
// POWER while Air is already active, double POWER in one step, and recharge
// cadence across all 3 difficulties.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, replay, result, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';
import { botRun } from '../bot';

const SHAPE: PackShape = shapeOf({
  pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }],
});

describe('adversarial: POWER and Air', () => {
  it('POWER(1) before charge does nothing, consumes zero charge, and Air still fires once charged', () => {
    const config: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 123456, simVersion: 2 };
    const base = botRun(round, SHAPE, config, 8000, { pick: 'right', air: false });

    // Find the first step where Air becomes charged (charge === need === 4 on Normal).
    let firstChargedStep = -1;
    let chargeAtHalf = -1;
    const runProbe = createRun(round, SHAPE, config);
    let idx = 0;
    for (let k = 0; k < base.steps; k += 1) {
      const now: Input[] = [];
      while (idx < base.inputs.length && base.inputs[idx]![0] === k) now.push(base.inputs[idx++]!);
      step(runProbe, now);
      const v = view(runProbe);
      if (v.air.charge === 2 && chargeAtHalf < 0) chargeAtHalf = k + 1;
      if (v.air.charge >= v.air.need && firstChargedStep < 0) {
        firstChargedStep = k + 1;
        break;
      }
    }
    expect(chargeAtHalf).toBeGreaterThan(0);
    expect(firstChargedStep).toBeGreaterThan(chargeAtHalf);

    // Spam POWER(1) at step 0, at partial charge, and 1 step before full charge.
    const spammed: Input[] = ([
      ...base.inputs,
      [0, 2, 1] as const,
      [chargeAtHalf, 2, 1] as const,
      [firstChargedStep - 1, 2, 1] as const,
    ] satisfies Input[]).sort((a, b) => a[0] - b[0]);

    // Up to firstChargedStep, spamming POWER(1) before full charge must be 100% identical to never sending it.
    expect(replay(round, SHAPE, config, spammed, firstChargedStep, true))
      .toEqual(replay(round, SHAPE, config, base.inputs, firstChargedStep, true));

    // And right at firstChargedStep, POWER(1) STILL triggers Air normally (nothing was consumed!).
    const triggerRun = createRun(round, SHAPE, config);
    const withRealAir: Input[] = ([...spammed, [firstChargedStep, 2, 1] as const] satisfies Input[]).sort((a, b) => a[0] - b[0]);
    let j = 0;
    let airStartedAt = -1;
    for (let k = 0; k <= firstChargedStep; k += 1) {
      const now: Input[] = [];
      while (j < withRealAir.length && withRealAir[j]![0] === k) now.push(withRealAir[j++]!);
      step(triggerRun, now);
      const v = view(triggerRun);
      if (v.events.some((e) => e.kind === 'airStart')) airStartedAt = k;
    }
    expect(airStartedAt).toBe(firstChargedStep);
    // Step `firstChargedStep` was the 1st of 300 active Air steps, so 299 remain.
    expect(view(triggerRun).air.activeSteps).toBe(299);
    expect(view(triggerRun).air.charge).toBe(0);
  });

  it('POWER values != 1 are skipped without error and without effect, both before and when Air is charged', () => {
    const config: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 654321, simVersion: 2 };
    const base = botRun(round, SHAPE, config, 8000, { pick: 'right', air: false });
    const badValues = [0, -1, -999, 2, 3, 4, 42, 1023, 2147483647];

    // Find a step when Air IS fully charged so we prove bad values don't trigger or consume charge even when ready.
    let chargedStep = -1;
    const probe = createRun(round, SHAPE, config);
    let idx = 0;
    for (let k = 0; k < base.steps; k += 1) {
      const now: Input[] = [];
      while (idx < base.inputs.length && base.inputs[idx]![0] === k) now.push(base.inputs[idx++]!);
      step(probe, now);
      if (view(probe).air.charge >= view(probe).air.need) {
        chargedStep = k + 1;
        break;
      }
    }
    expect(chargedStep).toBeGreaterThan(0);

    const polluted: Input[] = [...base.inputs];
    badValues.forEach((val, n) => {
      polluted.push([n * 10, 2, val]);
      polluted.push([chargedStep + n, 2, val]);
    });
    polluted.sort((a, b) => a[0] - b[0]);

    const expected = replay(round, SHAPE, config, base.inputs, base.steps, true);
    const actual = replay(round, SHAPE, config, polluted, base.steps, true);
    expect(actual).toEqual(expected);
  });

  it('POWER(1) while Air is already active has no effect (does not extend duration, reset stairs, or emit airStart)', () => {
    const config: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 888888, simVersion: 2 };
    const e = botRun(round, SHAPE, config, 12000, { pick: 'right', air: true });

    // Locate the first airStart step.
    let startStep = -1;
    const probe = createRun(round, SHAPE, config);
    let idx = 0;
    for (let k = 0; k < e.steps; k += 1) {
      const now: Input[] = [];
      while (idx < e.inputs.length && e.inputs[idx]![0] === k) now.push(e.inputs[idx++]!);
      step(probe, now);
      if (view(probe).events.some((ev) => ev.kind === 'airStart')) {
        startStep = k;
        break;
      }
    }
    expect(startStep).toBeGreaterThan(0);

    // Inject duplicate POWER(1) on the exact start step, mid-Air, 1 step before end, and on the exact airUntil step.
    const extraPowers: Input[] = [
      [startStep, 2, 1],
      [startStep + 1, 2, 1],
      [startStep + 150, 2, 1],
      [startStep + 299, 2, 1],
      [startStep + 300, 2, 1],
    ];
    const withExtras = [...e.inputs, ...extraPowers].sort((a, b) => a[0] - b[0]);

    const baseline = replay(round, SHAPE, config, e.inputs, e.steps, true);
    const actual = replay(round, SHAPE, config, withExtras, e.steps, true);
    expect(actual).toEqual(baseline);

    // Also verify Air ends at exact step startStep + 300 (5000 ms = 300 steps) and no extra airStart was emitted.
    const checkRun = createRun(round, SHAPE, config);
    let j = 0;
    let startsInWindow = 0;
    let endedAt = -1;
    for (let k = 0; k <= startStep + 305; k += 1) {
      const now: Input[] = [];
      while (j < withExtras.length && withExtras[j]![0] === k) now.push(withExtras[j++]!);
      step(checkRun, now);
      const v = view(checkRun);
      if (k >= startStep && v.events.some((ev) => ev.kind === 'airStart')) startsInWindow += 1;
      if (k >= startStep && v.events.some((ev) => ev.kind === 'airEnd')) endedAt = k;
    }
    expect(startsInWindow).toBe(1);
    expect(endedAt).toBe(startStep + 300);
  });

  it('Air charge thresholds match Easy (2, then 3), Normal (4, then 3), Hard (5, then 4)', () => {
    const expected: Record<1 | 2 | 3, { first: number; every: number }> = {
      1: { first: 2, every: 3 },
      2: { first: 4, every: 3 },
      3: { first: 5, every: 4 },
    };

    for (const diff of [1, 2, 3] as const) {
      const config: SimConfig = { ...configFor(diff), swarmStartMs: 700000 };
      const round: RoundRef = { seed: 1000 + diff, simVersion: 2 };
      const b = botRun(round, SHAPE, config, 20000, { pick: 'right', air: true });
      const starts: number[] = [];
      const run = createRun(round, SHAPE, config);
      let idx = 0;
      for (let k = 0; k < b.steps; k += 1) {
        const now: Input[] = [];
        while (idx < b.inputs.length && b.inputs[idx]![0] === k) now.push(b.inputs[idx++]!);
        step(run, now);
        const v = view(run);
        if (v.events.some((ev) => ev.kind === 'airStart')) {
          starts.push(v.gateLog.filter((g) => g.right).length);
        }
      }
      expect(starts.length).toBeGreaterThanOrEqual(2);
      expect(starts[0]).toBe(expected[diff].first);
      for (let i = 1; i < starts.length; i += 1) {
        expect(starts[i]! - starts[i - 1]!).toBe(expected[diff].every);
      }
    }
  });

  it('activating Air on the exact step after landing on a plain platform gives stair jump speed (900 px/s) on stair row 0, not shadowed by the old plain platform', () => {
    const config: SimConfig = { ...configFor(2), swarmStartMs: 700000 };
    const round: RoundRef = { seed: 90210, simVersion: 2 };
    const base = botRun(round, SHAPE, config, 6000, { pick: 'right', air: false });

    // Replay base inputs until Air is charged AND Kodee just landed on a plain platform,
    // then fire POWER(1) and hold x steady so Kodee lands straight back down on stair row 0.
    const run = createRun(round, SHAPE, config);
    let idx = 0;
    let airStartStep = -1;
    let stairRow0Y = -1;
    let firstLandingVy = -1;

    for (let k = 0; k < base.steps; k += 1) {
      const before = view(run);
      const now: Input[] = [];
      if (airStartStep < 0) {
        while (idx < base.inputs.length && base.inputs[idx]![0] === k) now.push(base.inputs[idx++]!);
        if (
          before.air.charge >= before.air.need
          && before.events.some((e) => e.kind === 'land')
          && before.platforms.some((p) => !p.gone && p.kind === 'plain' && p.y === before.y)
        ) {
          airStartStep = k;
          stairRow0Y = before.y;
          now.push([k, 2, 1]);
          // Keep Kodee centered over the exact spot where he landed.
          now.push([k, 1, Math.max(0, Math.min(1023, Math.round(before.x / 90)))]);
        }
      }

      step(run, now);
      const after = view(run);
      if (airStartStep >= 0 && k > airStartStep && after.events.some((e) => e.kind === 'land') && after.y === stairRow0Y) {
        firstLandingVy = after.vy;
        break;
      }
    }

    expect(airStartStep).toBeGreaterThan(0);
    // Stair row 0 is built at stairRow0Y; landing back on it must launch at stairJumpSpeed (900 px/s = 3840),
    // not plain jumpSpeed (720 px/s = 3072), otherwise Kodee cannot reach stair row 1 (+168 px > 144 px plain jump).
    expect(
      firstLandingVy,
      `seed=90210, airStartStep=${airStartStep}: landing back on stairRow0Y=${stairRow0Y / 256}px gave vy=${firstLandingVy} (720 px/s plain jump) instead of 3840 (900 px/s stair jump) because old plain platform at p.y === s.y was not retired`,
    ).toBe(3840);
  });

  it('landing strictly over a real Air stair does not break an adjacent fake stair and fall through the real stair', () => {
    // Column 0 is [24, 120], column 1 is [132, 228], column 2 is [240, 336].
    // Position Kodee at MOVE 384 (384 * 90 = 34560 = 135.0 px, strictly inside real column 1 [132, 228]
    // with feet [121, 149] completely clear of fake column 0 [24, 120]).
    const PX = 256;
    const cfg: SimConfig = { ...configFor(1), airAtCorrect: 1, swarmStartMs: 700000 };
    let tested = false;

    for (let seed = 1; seed <= 30 && !tested; seed += 1) {
      const round: RoundRef = { seed, simVersion: 2 };
      const base = botRun(round, SHAPE, cfg, 4000, { pick: 'right', air: false });
      const run = createRun(round, SHAPE, cfg);
      let idx = 0;
      let airStarted = false;

      for (let k = 0; k < base.steps; k += 1) {
        const before = view(run);
        const now: Input[] = [];
        if (!airStarted) {
          while (idx < base.inputs.length && base.inputs[idx]![0] === k) now.push(base.inputs[idx++]!);
          const onPlat = before.platforms.some((p) => !p.gone && p.y === before.y);
          // Wait until after the gate launch apex (falling) so Kodee lands on stair row 0 and climbs row by row.
          if (before.air.charge >= before.air.need && !onPlat && before.vy < 0) {
            now.push([k, 2, 1]);
          }
        } else {
          // Steer to x = 135.0 px (MOVE 384 -> 34560 units), strictly over real column 1 [132, 228].
          now.push([k, 1, 384]);
        }

        step(run, now);
        const after = view(run);

        if (!airStarted && after.events.some((e) => e.kind === 'airStart')) {
          airStarted = true;
        } else if (airStarted && before.vy < 0 && after.x === 135 * PX) {
          // Check if Kodee just crossed ANY stair row downward where col 0 is fake and col 1 is real stair.
          const crossedFakeCol0 = before.platforms.find(
            (p) => !p.gone && p.kind === 'fake' && p.x === 24 * PX && before.y >= p.y && after.y <= p.y,
          );
          if (crossedFakeCol0 !== undefined) {
            const hasRealCol1 = before.platforms.some(
              (p) => !p.gone && p.kind === 'stair' && p.x === 132 * PX && p.y === crossedFakeCol0.y,
            );
            expect(hasRealCol1).toBe(true);
            tested = true;
            expect(
              after.events.some((e) => e.kind === 'fakeBreak'),
              `seed=${seed}, step=${k}, x=135px (over real col 1 [132..228], feet [121..149]): sim broke adjacent fake col 0 [24..120] and dropped Kodee through the real stair`,
            ).toBe(false);
            expect(after.events.some((e) => e.kind === 'land')).toBe(true);
            expect(after.vy).toBe(3840);
            break;
          }
        }
      }
    }

    expect(tested).toBe(true);
  });
});
