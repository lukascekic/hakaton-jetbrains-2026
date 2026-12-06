// Point 7: First 15 s (900 steps) protection never ends a run (plain fall,
// fall after a gate row, fall during Air, and Hard where swarm starts at 600);
// idle player ends due to the swarm within 30 s on Normal across 500 seeds;
// swarm is never more than leashPx below the camera anchor.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, replay, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig,
} from '../../src/index';
import { botRun } from '../bot';

const PX = 256;
const SHAPE: PackShape = shapeOf({
  pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }],
});

describe('adversarial: first 15 s protection and swarm', () => {
  it('a fall in the first 900 steps never ends the run on Easy, Normal, or Hard (even when swarm starts at step 600 on Hard)', () => {
    for (const diff of [1, 2, 3] as const) {
      const cfg = configFor(diff);
      // Shallow fall line guarantees repeated falls during steps 0..899.
      const shallow: SimConfig = { ...cfg, worldAnchorBelowPx: 24 };
      const inputs: Input[] = [];
      for (let k = 0; k < 900; k += 6) inputs.push([k, 1, (k * 97) % 1024]);

      for (const seed of [1, 2, 3, 4, 5]) {
        const run = createRun({ seed, simVersion: 2 }, SHAPE, shallow);
        let idx = 0;
        for (let k = 0; k < 900; k += 1) {
          const now: Input[] = [];
          while (idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
          step(run, now);
          const v = view(run);
          expect(v.alive, `died at step ${k + 1} during grace (diff=${diff}, seed=${seed})`).toBe(true);
        }
      }

      // On Hard with standard config, an idle player must also stay alive through all 900 steps
      // despite the swarm starting at step 600.
      if (diff === 3) {
        const hardIdle = replay({ seed: 42, simVersion: 2 }, SHAPE, cfg, [], 900, false);
        expect(hardIdle.alive).toBe(true);
        expect(hardIdle.fellAtStep).toBeNull();
      }
    }
  });

  it('a fall in the first 900 steps AFTER passing a gate row never ends the run', () => {
    const cfg = configFor(2);
    const round: RoundRef = { seed: 1830492211, simVersion: 2 };
    const run = createRun(round, SHAPE, cfg);
    let lastLand = 0;
    let passedGateStep = -1;
    let fellAndReturnedAfterGate = false;

    for (let k = 0; k < 900; k += 1) {
      const v = view(run);
      if (v.events.some((e) => e.kind === 'land')) lastLand = v.y;
      const now: Input[] = [];

      if (passedGateStep < 0) {
        // Climb quickly to pass row 0 on the right plate well before step 900.
        if (k % 6 === 0) {
          const live = v.platforms.filter((p) => !p.gone && p.y > Math.max(lastLand, v.bestY - 200 * PX));
          const lowest = live.reduce((m, p) => Math.min(m, p.y), Infinity);
          const nextRow = live.filter((p) => p.y === lowest);
          const near = nextRow.length > 0
            ? nextRow.reduce((b, p) => (Math.abs(p.x + (p.w >> 1) - v.x) < Math.abs(b.x + (b.w >> 1) - v.x) ? p : b))
            : v.platforms[v.platforms.length - 1]!;
          let target = near.x + (near.w >> 1);
          const row = v.gateRows.find((r) => r.plates.every((p) => p.state === 'idle'));
          if (row) {
            const trig = row.y + 46 * PX;
            const rightPlate = row.plates.find((p) => p.choice === 0)!;
            if (lastLand >= trig - 130 * PX && v.y < trig) target = rightPlate.x + (rightPlate.w >> 1);
          }
          now.push([k, 1, Math.max(0, Math.min(1023, Math.round(target / 90)))]);
        }
      } else {
        // After launching through row 0, steer hard to the far wall (x = 20 px) away from platforms to force a fall!
        now.push([k, 1, 0]);
      }

      const beforeAnchor = v.bestY;
      step(run, now);
      const after = view(run);
      expect(after.alive, `died at step ${k + 1} after gate launch during grace`).toBe(true);
      if (passedGateStep < 0 && after.gateLog.length > 0) passedGateStep = k;
      if (passedGateStep >= 0 && after.bestY < beforeAnchor) {
        fellAndReturnedAfterGate = true;
      }
    }

    expect(passedGateStep).toBeGreaterThan(0);
    expect(passedGateStep).toBeLessThan(600);
    expect(fellAndReturnedAfterGate).toBe(true);
  });

  it('grace return after a gate launch returns Kodee onto a platform that still exists (not pruned empty void)', () => {
    // docs/dizajn.md §1: "pad ne završava rundu: Kodee se vraća na najvišu platformu koju je dotakao."
    const cfg = configFor(2);
    const round: RoundRef = { seed: 1830492211, simVersion: 2 };
    const run = createRun(round, SHAPE, cfg);
    let lastLand = 0;
    let passedGateStep = -1;
    let checkedReturn = false;

    for (let k = 0; k < 900; k += 1) {
      const v = view(run);
      if (v.events.some((e) => e.kind === 'land')) lastLand = v.y;
      const now: Input[] = [];

      if (passedGateStep < 0) {
        if (k % 6 === 0) {
          const live = v.platforms.filter((p) => !p.gone && p.y > Math.max(lastLand, v.bestY - 200 * PX));
          const lowest = live.reduce((m, p) => Math.min(m, p.y), Infinity);
          const nextRow = live.filter((p) => p.y === lowest);
          const near = nextRow.length > 0
            ? nextRow.reduce((b, p) => (Math.abs(p.x + (p.w >> 1) - v.x) < Math.abs(b.x + (b.w >> 1) - v.x) ? p : b))
            : v.platforms[v.platforms.length - 1]!;
          let target = near.x + (near.w >> 1);
          const row = v.gateRows.find((r) => r.plates.every((p) => p.state === 'idle'));
          if (row) {
            const trig = row.y + 46 * PX;
            const rightPlate = row.plates.find((p) => p.choice === 0)!;
            if (lastLand >= trig - 130 * PX && v.y < trig) target = rightPlate.x + (rightPlate.w >> 1);
          }
          now.push([k, 1, Math.max(0, Math.min(1023, Math.round(target / 90)))]);
        }
      } else {
        // Steer away from platforms after launch so Kodee drops past the fall line without landing.
        now.push([k, 1, 0]);
      }

      const beforeAnchor = v.bestY;
      step(run, now);
      const after = view(run);
      if (passedGateStep < 0 && after.gateLog.length > 0) passedGateStep = k;
      if (passedGateStep >= 0 && after.bestY < beforeAnchor) {
        checkedReturn = true;
        const hasLivePlatformHere = after.platforms.some(
          (p) => !p.gone && p.y === after.y && after.x >= p.x && after.x <= p.x + p.w,
        );
        expect(
          hasLivePlatformHere,
          `grace return at step ${k + 1} placed Kodee at (${after.x / PX}px, ${after.y / PX}px), but no live platform exists there (lowest platform y=${Math.min(...after.platforms.map((p) => p.y)) / PX}px)`,
        ).toBe(true);
        break;
      }
    }

    expect(checkedReturn).toBe(true);
  });

  it('a fall in the first 900 steps DURING Air never ends the run', () => {
    // Easy has airAtCorrect = 2; also test with airAtCorrect = 1 + shallow fall line to guarantee
    // a fall happens while Air is actively running before step 900.
    const easyAirFall: SimConfig = { ...configFor(1), airAtCorrect: 1, worldAnchorBelowPx: 140 };
    const round: RoundRef = { seed: 7711, simVersion: 2 };
    const run = createRun(round, SHAPE, easyAirFall);
    let lastLand = 0;
    let airStartedInGrace = false;
    let fellDuringAirInGrace = false;

    for (let k = 0; k < 900; k += 1) {
      const v = view(run);
      if (v.events.some((e) => e.kind === 'land')) lastLand = v.y;
      const now: Input[] = [];

      if (v.air.activeSteps === 0 && v.air.charge >= v.air.need) {
        now.push([k, 2, 1]);
      }

      if (v.air.activeSteps > 0) {
        // Actively steer onto fake stairs so Kodee falls through them during Air!
        const fake = v.platforms.find((p) => !p.gone && p.kind === 'fake' && p.y <= v.y + 80 * PX);
        if (fake) now.push([k, 1, Math.max(0, Math.min(1023, Math.round((fake.x + (fake.w >> 1)) / 90)))]);
      } else if (k % 6 === 0) {
        const live = v.platforms.filter((p) => !p.gone && p.y > Math.max(lastLand, v.bestY - 200 * PX));
        const lowest = live.reduce((m, p) => Math.min(m, p.y), Infinity);
        const nextRow = live.filter((p) => p.y === lowest);
        const near = nextRow.length > 0
          ? nextRow.reduce((b, p) => (Math.abs(p.x + (p.w >> 1) - v.x) < Math.abs(b.x + (b.w >> 1) - v.x) ? p : b))
          : v.platforms[v.platforms.length - 1]!;
        let target = near.x + (near.w >> 1);
        const row = v.gateRows.find((r) => r.plates.every((p) => p.state === 'idle'));
        if (row) {
          const trig = row.y + 46 * PX;
          const rightPlate = row.plates.find((p) => p.choice === 0)!;
          if (lastLand >= trig - 130 * PX && v.y < trig) target = rightPlate.x + (rightPlate.w >> 1);
        }
        now.push([k, 1, Math.max(0, Math.min(1023, Math.round(target / 90)))]);
      }

      const beforeAnchor = v.bestY;
      step(run, now);
      const after = view(run);
      expect(after.alive, `died at step ${k + 1} during Air in first 900 steps`).toBe(true);
      if (after.events.some((e) => e.kind === 'airStart')) airStartedInGrace = true;
      if (after.air.activeSteps > 0 && after.bestY < beforeAnchor) fellDuringAirInGrace = true;
    }

    expect(airStartedInGrace).toBe(true);
    expect(fellDuringAirInGrace).toBe(true);
  });

  it('an idle player on Normal ends the run due to the swarm within 30 s (<= 1800 steps) across 500 seeds', () => {
    const normal = configFor(2);
    for (let i = 1; i <= 500; i += 1) {
      const seed = Math.imul(i, 2654435761) | 0;
      const run = createRun({ seed, simVersion: 2 }, SHAPE, normal);
      let k = 0;
      for (; k < 1800; k += 1) {
        if (!view(run).alive) break;
        step(run, []);
      }
      const end = view(run);
      expect(end.alive, `idle player survived > 30 s on seed=${seed}`).toBe(false);
      expect(k, `idle player lasted ${k} steps (> 1800) on seed=${seed}`).toBeLessThanOrEqual(1800);
      expect(end.swarm, `idle player died without swarm on seed=${seed}`).not.toBeNull();
      expect(end.swarm!.y, `idle player fell instead of swarm touch on seed=${seed}`).toBeGreaterThanOrEqual(end.y);
    }
  }, 60000);

  it('the swarm is never more than leashPx (320 px) below the camera anchor across launches, misses, Air, grace, and CONTINUE', () => {
    for (const diff of [1, 2, 3] as const) {
      const cfg = configFor(diff);
      const leash = cfg.swarmLeashPx! * PX;
      for (const seed of [17, 29, 43]) {
        const round: RoundRef = { seed: seed * 100 + diff, simVersion: 2 };
        const b = botRun(round, SHAPE, cfg, 20000, { pick: seed === 29 ? 'random' : 'right', air: true, seed });
        const inputs: Input[] = b.result.fellAtStep !== null
          ? [...b.inputs, [b.result.fellAtStep, 3, 0] as const].sort((a, c) => a[0] - c[0])
          : b.inputs;
        const total = b.result.fellAtStep !== null ? b.result.fellAtStep + 900 : b.steps;

        const run = createRun(round, SHAPE, cfg);
        let idx = 0;
        let sawSwarm = false;
        for (let k = 0; k < total; k += 1) {
          const now: Input[] = [];
          while (idx < inputs.length && inputs[idx]![0] === k) now.push(inputs[idx++]!);
          step(run, now);
          const v = view(run);
          if (v.swarm !== null) {
            sawSwarm = true;
            expect(
              v.bestY - v.swarm.y,
              `swarm lagged > leashPx at step ${k + 1} (diff=${diff}, seed=${round.seed}): bestY=${v.bestY}, swarmY=${v.swarm.y}`,
            ).toBeLessThanOrEqual(leash);
          }
        }
        expect(sawSwarm).toBe(true);
      }
    }
  }, 60000);
});
