// Fixes after the review of task 05 (SIM_VERSION 3): a grace return and a
// CONTINUE never leave Kodee under a used gate row, where no jump reaches the
// exits; the swarm pulse counts down to the step that speeds it up.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, restore, shapeOf, step, view,
  type Input, type PackShape, type Run, type SimConfig, type View,
} from '../src/index';
import { botRun } from './bot';

const PX = 256;
const shape: PackShape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }] });
const normal = configFor(2);
/** Highest plain jump (720 px/s, 1800 px/s^2). */
const JUMP = 144 * PX;
/** Half the feet plus the landing forgiveness. */
const REACH = 20 * PX;
/** Exit platforms stand this far above the bottom of the band. */
const EXIT = (92 + 40) * PX;

const toMove = (x: number): number => Math.max(0, Math.min(1023, Math.round(x / 90)));
const centerOf = (p: { x: number; w: number }): number => p.x + (p.w >> 1);

interface Through {
  run: Run;
  inputs: Input[];
  /** Step in which row 0 was passed. */
  passed: number;
  /** Height of row 0's exit platforms. */
  exitY: number;
  /** Every view after a step, from the pass on. */
  after: View[];
}

/**
 * Climbs like the test bot until row 0 is passed through the right plate, or
 * through a wrong one, then holds Kodee against the left wall (x = 20 px), away
 * from every exit platform, for `more` steps or until the run ends.
 */
function throughRow0(seed: number, config: SimConfig, right: boolean, more: number): Through {
  const run = createRun({ seed, simVersion: 3 }, shape, config);
  const inputs: Input[] = [];
  let lastLand = 0;
  let passed = -1;
  let exitY = -1;
  const after: View[] = [];
  for (let k = 0; k < 2000; k += 1) {
    const v = view(run);
    if (!v.alive || (passed >= 0 && k > passed + more)) break;
    if (v.events.some((e) => e.kind === 'land')) lastLand = v.y;
    const now: Input[] = [];
    if (passed >= 0) {
      if (k === passed + 1) now.push([k, 1, 0]);
    } else if (k % 6 === 0) {
      const live = v.platforms.filter((p) => !p.gone && p.kind !== 'fake' && p.y > Math.max(lastLand, v.bestY - 200 * PX));
      const lowest = live.reduce((m, p) => Math.min(m, p.y), Infinity);
      const row = live.filter((p) => p.y === lowest);
      let target = row.length > 0 ? centerOf(row.reduce((b, p) => (Math.abs(centerOf(p) - v.x) < Math.abs(centerOf(b) - v.x) ? p : b))) : v.x;
      const gate = v.gateRows[0];
      if (gate && gate.plates.every((p) => p.state === 'idle')) {
        const trig = gate.y + 46 * PX;
        const plate = gate.plates.find((p) => (p.choice === 0) === right)!;
        if (lastLand >= trig - 130 * PX && lastLand < trig && v.y < trig) target = centerOf(plate);
      }
      now.push([k, 1, toMove(target)]);
    }
    inputs.push(...now);
    step(run, now);
    const a = view(run);
    if (passed < 0 && a.gateLog.length > 0) {
      passed = k;
      exitY = a.gateRows[0]!.y + EXIT;
      expect(a.gateLog[0]!.right).toBe(right);
    }
    if (passed >= 0) after.push(a);
  }
  expect(passed, 'row 0 was never passed').toBeGreaterThan(0);
  return { run, inputs, passed, exitY, after };
}

/** A live, real (not invented) platform under Kodee's feet at his height. */
function standsOnPlatform(v: View): boolean {
  return v.platforms.some((p) => !p.gone && p.kind !== 'fake' && p.y === v.y && v.x + REACH > p.x && v.x - REACH < p.x + p.w);
}

describe('grace return after a gate row (review, item 1)', () => {
  for (const right of [true, false]) {
    it(`after the ${right ? 'right' : 'wrong'} plate, a fall returns Kodee onto a live platform from which the exits are reachable`, () => {
      // Review reproduction: seed 42, Normal, pairs with 1, 2, 2, 1 traps.
      const t = throughRow0(42, normal, right, 400);
      const back = t.after.findIndex((v, i) => i > 0 && v.bestY < t.after[i - 1]!.bestY);
      expect(back, 'no grace return after row 0').toBeGreaterThan(0);
      const v = t.after[back]!;
      expect(v.step).toBeLessThanOrEqual(900);
      expect(v.alive).toBe(true);
      expect(standsOnPlatform(v), `returned to (${v.x / PX} px, ${v.y / PX} px) with no platform there`).toBe(true);
      expect(v.y + JUMP, `returned to ${v.y / PX} px; the exits of row 0 are at ${t.exitY / PX} px`).toBeGreaterThanOrEqual(t.exitY);
    });
  }

  it('after a grace return Kodee stands on that platform until the next MOVE', () => {
    const t = throughRow0(42, normal, true, 300);
    const back = t.after.findIndex((v, i) => i > 0 && v.bestY < t.after[i - 1]!.bestY);
    expect(back).toBeGreaterThan(0);
    const landed = t.after[back]!;
    const rest = t.after.slice(back + 1);
    expect(rest.length).toBeGreaterThan(120);
    for (const v of rest) {
      expect(v.alive).toBe(true);
      expect(v.x).toBe(landed.x);
      expect(v.bestY).toBeGreaterThanOrEqual(landed.bestY);
    }
  });
});

describe('CONTINUE under a used gate row (review, item 2)', () => {
  it('a fall under row 0 after a wrong plate continues from a height that reaches the exits', () => {
    // Review reproduction: no protection, no swarm, wrong plate of row 0, a fall.
    const config: SimConfig = { ...normal, graceMs: 0, swarmStartMs: 700000 };
    const t = throughRow0(42, config, false, 400);
    const fell = t.after.at(-1)!;
    expect(fell.alive).toBe(false);
    const k = fell.step - 1;
    expect(fell.y).toBeLessThan(t.exitY - JUMP);

    const inputs: Input[] = [...t.inputs, [k, 3, 0]];
    const run = restore({ seed: 42, simVersion: 3 }, shape, config, inputs, k + 1);
    const v = view(run);
    expect(v.alive).toBe(true);
    const safe = v.platforms.find((p) => p.kind === 'continue')!;
    expect(safe.y).toBe(v.y);
    expect(safe.w).toBe(200 * PX);
    expect(v.bestY).toBe(v.y);
    expect(v.y + JUMP, `continued at ${v.y / PX} px; the exits of row 0 are at ${t.exitY / PX} px`).toBeGreaterThanOrEqual(t.exitY);
    expect(v.y).toBeLessThanOrEqual(t.exitY);

    // And Kodee does get past the row: steer to an exit and land at its height or higher.
    const exit = v.platforms.find((p) => p.kind === 'exit' && !p.gone && p.y === t.exitY)!;
    expect(exit).toBeDefined();
    let above = false;
    for (let n = 0; n < 120 && !above; n += 1) {
      step(run, n === 0 ? [[k + 1, 1, toMove(centerOf(exit))]] : []);
      const w = view(run);
      if (w.events.some((e) => e.kind === 'land') && w.y >= t.exitY) above = true;
    }
    expect(above).toBe(true);
  });

  it('a fall above the used row keeps the height of the fall', () => {
    const t = throughRow0(42, { ...normal, graceMs: 0, swarmStartMs: 700000 }, true, 400);
    const fell = t.after.at(-1)!;
    expect(fell.alive).toBe(false);
    expect(fell.y).toBeGreaterThan(t.exitY);
    const k = fell.step - 1;
    const v = view(restore({ seed: 42, simVersion: 3 }, shape, { ...normal, graceMs: 0, swarmStartMs: 700000 }, [...t.inputs, [k, 3, 0]], k + 1));
    expect(v.alive).toBe(true);
    expect(v.y).toBe(fell.y);
  });
});

describe('swarm pulse (review, item 4)', () => {
  it('nextStepIn is 1 in the view right before the step that speeds the swarm up, and counts down to it', () => {
    const b = botRun({ seed: 1830492211, simVersion: 3 }, shape, normal, 5000);
    const run = createRun({ seed: 1830492211, simVersion: 3 }, shape, normal);
    let i = 0;
    let before = view(run);
    let ups = 0;
    for (let k = 0; k < b.steps; k += 1) {
      const now: Input[] = [];
      while (i < b.inputs.length && b.inputs[i]![0] === k) now.push(b.inputs[i++]!);
      step(run, now);
      const v = view(run);
      if (before.swarm !== null && v.swarm !== null) {
        if (v.swarm.speed > before.swarm.speed) {
          ups += 1;
          expect(before.swarm.nextStepIn, `step ${k}`).toBe(1);
          expect(v.swarm.nextStepIn).toBe((normal.swarmStepEveryMs! * 3) / 50);
        } else {
          expect(v.swarm.nextStepIn, `step ${k}`).toBe(before.swarm.nextStepIn - 1);
        }
      }
      before = v;
    }
    expect(ups).toBeGreaterThan(1);
  });
});

// Luka, 2026-12-06, after playing: "after a revive you die fast": 7 s of
// protection after a CONTINUE (a fall puts Kodee back, as in the first 15 s),
// and a boost when no real platform above is within a plain jump.
describe('after a revive: 7 s of protection and a boost when nothing is near', () => {
  const config: SimConfig = { ...normal, graceMs: 0, swarmStartMs: 700000 };
  const JUMP_VEL = (720 * 64) / 15;
  const BOOST_VEL = (1260 * 64) / 15;
  const CONT_GRACE = 420;
  const realAbove = (v: View): boolean => v.platforms.some((p) => !p.gone && p.kind !== 'fake' && p.y > v.y && p.y - v.y <= JUMP);

  function revived(): { run: Run; k: number } {
    const t = throughRow0(42, config, false, 400);
    const fell = t.after.at(-1)!;
    expect(fell.alive).toBe(false);
    const k = fell.step - 1;
    return { run: restore({ seed: 42, simVersion: 4 }, shape, config, [...t.inputs, [k, 3, 0]], k + 1), k };
  }

  it('the take-off after a revive is the boost exactly when no real platform above is within a plain jump', () => {
    const { run } = revived();
    const v = view(run);
    expect(v.alive).toBe(true);
    expect(v.vy).toBe(realAbove(v) ? JUMP_VEL : BOOST_VEL);
  });

  it('a fall in the 7 s after a revive puts Kodee back; after them a fall ends the run', () => {
    const { run, k } = revived();
    expect(view(run).graceLeft).toBe(CONT_GRACE);
    // Only the revive platform is left, and Kodee is steered off it, to the right wall.
    const st = run as unknown as { platforms: { kind: string }[] };
    const strip = (): void => { st.platforms = st.platforms.filter((p) => p.kind === 'continue'); };
    let returned = 0;
    let n = k + 1;
    for (; n < k + 1 + CONT_GRACE - 1; n += 1) {
      strip();
      step(run, (n - k - 1) % 30 === 0 ? [[n, 1, 1023]] : []);
      const w = view(run);
      expect(w.alive, `ended at step ${n}, inside the protection`).toBe(true);
      if (w.events.some((e) => e.kind === 'return')) returned += 1;
    }
    expect(returned).toBeGreaterThan(0);
    let ended = false;
    for (let m = 0; m < 600 && !ended; m += 1, n += 1) {
      strip();
      step(run, m % 30 === 0 ? [[n, 1, 1023]] : []);
      ended = !view(run).alive;
    }
    expect(ended).toBe(true);
  });

  it('with nothing within a plain jump above, a revive and a return both take off with the boost', () => {
    const t = throughRow0(42, config, false, 400);
    const fell = t.after.at(-1)!;
    const k = fell.step - 1;
    // The state before the step of the fall, with every platform above it taken away.
    const run = restore({ seed: 42, simVersion: 4 }, shape, config, t.inputs, k);
    const st = run as unknown as { platforms: { y: number }[]; y: number };
    st.platforms = st.platforms.filter((p) => p.y <= st.y);
    step(run, [...t.inputs.filter((x) => x[0] === k), [k, 3, 0]]);
    const v = view(run);
    expect(v.alive).toBe(true);
    expect(realAbove(v)).toBe(false);
    expect(v.vy).toBe(BOOST_VEL);
    expect(v.events.map((e) => e.kind)).toContain('launch');
  });
});

// Luka, 2026-12-06: the bulb on every pair the first time it shows in a round,
// so the player sees the right answer once and then tries to remember it.
describe('the bulb on the first row of every pair', () => {
  it('in every round the first row of each pair has the bulb', () => {
    let rows = 0;
    let firsts = 0;
    for (let seed = 1; seed <= 60; seed += 1) {
      const b = botRun({ seed, simVersion: 5 }, shape, normal, 9000);
      const run = createRun({ seed, simVersion: 5 }, shape, normal);
      let i = 0;
      for (let k = 0; k < b.steps; k += 1) {
        const now: Input[] = [];
        while (i < b.inputs.length && b.inputs[i]![0] === k) now.push(b.inputs[i++]!);
        step(run, now);
      }
      const seen = new Set<number>();
      for (const g of view(run).gateLog) {
        rows += 1;
        if (!seen.has(g.pairIndex)) {
          firsts += 1;
          expect(g.bulb, `seed ${seed}, row ${g.rowId}, pair ${g.pairIndex}`).toBe(true);
          seen.add(g.pairIndex);
        }
      }
    }
    expect(firsts).toBeGreaterThan(60);
    expect(rows).toBeGreaterThan(firsts);
  });
});
