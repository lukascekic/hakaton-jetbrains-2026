// One test per rule of docs/dizajn.md, section 1 (order 05-1, point 3), plus
// CONTINUE (point 4) and maxHeight (point 5).
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, maxHeight, replay, restore, result, shapeOf, step, view,
  type Input, type PackShape, type RoundRef, type SimConfig, type View,
} from '../src/index';
import { botRun } from './bot';

const PX = 256;
const round: RoundRef = { seed: 1830492211, simVersion: 2 };
const shape: PackShape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }, { traps: [{}, {}] }] });
const normal = configFor(2);
const noSwarm: SimConfig = { ...normal, swarmStartMs: 700000 };

/** Replays inputs step by step and hands every view (with the one before) to look. */
function watch(r: RoundRef, sh: PackShape, config: SimConfig, inputs: readonly Input[], steps: number, look: (v: View, before: View, k: number) => void): View {
  const run = createRun(r, sh, config);
  let i = 0;
  let before = view(run);
  for (let k = 0; k < steps; k += 1) {
    const now: Input[] = [];
    while (i < inputs.length && inputs[i]![0] === k) now.push(inputs[i++]!);
    step(run, now);
    const v = view(run);
    look(v, before, k);
    before = v;
  }
  return before;
}

describe('configFor', () => {
  for (const level of [1, 2, 3] as const) {
    it(`configFor(${level}) equals node design/check-tuning.mjs --config ${level}`, () => {
      const out = execFileSync(process.execPath, ['design/check-tuning.mjs', '--config', String(level)], { cwd: new URL('../../', import.meta.url), encoding: 'utf8' });
      const printed = JSON.parse(out.slice(out.indexOf('\n{') + 1)) as Record<string, number>;
      expect({ ...configFor(level) }).toEqual(printed);
      expect(Object.keys(printed).length).toBe(64); // 63 + continueBoostSpeed (Luka, 2026-12-06)
    });
  }
});

describe('gates', () => {
  const c = botRun(round, shape, noSwarm, 12000);

  it('the right plate launches Kodee 441 px above the trigger line', () => {
    let lineY = -1;
    let top = -1;
    const apexes: number[] = [];
    watch(round, shape, noSwarm, c.inputs, c.steps, (v) => {
      if (v.events.some((e) => e.kind === 'launch')) {
        lineY = v.y;
        top = v.y;
        expect(v.vy).toBe(5376); // 1260 px/s
      } else if (lineY >= 0 && v.events.some((e) => e.kind === 'land')) {
        apexes.push(top - lineY);
        lineY = -1;
      } else if (lineY >= 0 && v.y > top) {
        top = v.y;
      }
    });
    expect(apexes.length).toBeGreaterThan(3);
    for (const a of apexes) expect(a).toBe(441 * PX);
  });

  it('a wrong plate gives a plain jump and brings the swarm 96 px closer', () => {
    const early = { ...normal, swarmStartMs: 1000 };
    const b = botRun(round, shape, early, 6000, { pick: 'random', seed: 7 });
    let misses = 0;
    watch(round, shape, early, b.inputs, b.steps, (v, before) => {
      if (!v.events.some((e) => e.kind === 'miss')) return;
      misses += 1;
      expect(v.vy).toBe(3072); // 720 px/s
      const expected = Math.max(before.swarm!.y + 96 * PX + v.swarm!.speed, v.bestY - 320 * PX);
      expect(v.swarm!.y).toBe(expected);
    });
    expect(misses).toBeGreaterThan(0);
  });

  it('a row counts once: one plate is chosen, the others fade, and each row is logged once', () => {
    const b = botRun(round, shape, noSwarm, 12000, { pick: 'random', seed: 3 });
    const end = watch(round, shape, noSwarm, b.inputs, b.steps, (v) => {
      for (const row of v.gateRows) {
        const used = row.plates.filter((p) => p.state !== 'idle');
        if (used.length === 0) continue;
        expect(used.length).toBe(row.plates.length);
        expect(row.plates.filter((p) => p.state === 'right' || p.state === 'wrong').length).toBe(1);
      }
    });
    const ids = end.gateLog.map((e) => e.rowId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(10);
    for (const e of end.gateLog) expect(e.triggerStep).toBeGreaterThanOrEqual(e.announceStep);
  });

  it('the first row is at 600 px; the next 840 px above the first landing after the row before', () => {
    const rows = new Map<number, number>();
    let awaiting = false;
    let expectedNext: number | null = null;
    watch(round, shape, noSwarm, c.inputs, c.steps, (v, before) => {
      if (v.step === 1) expect(v.gateRows[0]!.y).toBe(600 * PX);
      if (v.events.some((e) => e.kind === 'hit' || e.kind === 'miss')) awaiting = true;
      else if (awaiting && v.events.some((e) => e.kind === 'land')) {
        awaiting = false;
        expectedNext = v.y + 840 * PX;
      }
      for (const r of v.gateRows) {
        if (rows.has(r.id)) continue;
        rows.set(r.id, r.y);
        if (r.id > 0) expect(r.y).toBe(expectedNext);
      }
      void before;
    });
    expect(rows.size).toBeGreaterThan(5);
  });

  it('between the approach and the exit platforms there are no other platforms', () => {
    watch(round, shape, noSwarm, c.inputs, c.steps, (v) => {
      for (const r of v.gateRows) {
        if (r.plates.some((p) => p.state !== 'idle')) continue;
        const inside = v.platforms.filter((p) => !p.gone && p.y > r.y - 60 * PX && p.y < r.y + 132 * PX);
        expect(inside).toEqual([]);
      }
    });
  });

  it('three plates come from row 5 on Normal, only for pairs with two traps; never on Easy', () => {
    // Three plates are off in the tuning (Luka, 2026-12-06); the rule is tested with them on from row 5.
    const b = botRun(round, shape, { ...noSwarm, threeGatesFromRow: 5 }, 20000, { pick: 'random', seed: 11 });
    const log = b.log;
    expect(log.some((e) => e.plates === 3)).toBe(true);
    log.forEach((e, i) => {
      if (e.plates === 3) {
        expect(i + 1).toBeGreaterThanOrEqual(5);
        expect(shape.trapsPerPair[e.pairIndex]).toBe(2);
      } else if (i + 1 >= 5) {
        expect(shape.trapsPerPair[e.pairIndex]).toBe(1);
      }
    });
    const easy = { ...configFor(1), swarmStartMs: 700000 };
    expect(botRun(round, shape, easy, 20000, { pick: 'random', seed: 11 }).log.every((e) => e.plates === 2)).toBe(true);
  });

  it('a round uses 4 pairs in circles; a smaller pack repeats its pairs', () => {
    const six = shapeOf({ pairs: [1, 2, 3, 4, 5, 6].map(() => ({ traps: [{}] })) });
    // The pack's pairs start at row 2; rows 0 and 1 are the practice rows.
    const log = botRun(round, six, noSwarm, 20000).log.slice(2);
    expect(log.every((e) => e.pairIndex >= 0)).toBe(true);
    const used = new Set(log.map((e) => e.pairIndex));
    expect(used.size).toBe(4);
    for (let i = 0; i + 4 <= log.length; i += 4) expect(new Set(log.slice(i, i + 4).map((e) => e.pairIndex)).size).toBe(4);
    const one = shapeOf({ pairs: [{ traps: [{}] }] });
    expect(botRun(round, one, noSwarm, 6000).log.slice(2).every((e) => e.pairIndex === 0)).toBe(true);
  });

  it('rows 0 and 1 are practice rows: pairIndex -1 and -2, two plates, the bulb over the right plate', () => {
    const twoTraps = shapeOf({ pairs: [1, 2, 3, 4].map(() => ({ traps: [{}, {}] })) });
    for (const seed of [1, 2, 3, 4, 5]) {
      const r: RoundRef = { seed, simVersion: 2 };
      const first = view(createRun(r, twoTraps, { ...noSwarm, threeGatesFromRow: 1 })).gateRows[0]!;
      expect(first.pairIndex).toBe(-1);
      expect(first.plates.length).toBe(2);
      expect(first.bulbPlate).toBe(first.plates.findIndex((p) => p.choice === 0));
      expect(first.plates.map((p) => p.choice).sort()).toEqual([0, 1]);
      const log = botRun(r, twoTraps, { ...noSwarm, threeGatesFromRow: 1 }, 20000, { pick: 'random', seed }).log;
      expect(log.length).toBeGreaterThanOrEqual(3);
      expect(log.slice(0, 2).map((e) => [e.pairIndex, e.plates, e.bulb])).toEqual([[-1, 2, true], [-2, 2, true]]);
      // Row 2 is the first row of a real pair: the bulb stands on it.
      expect(log[2]!.pairIndex).toBeGreaterThanOrEqual(0);
      expect(log[2]!.bulb).toBe(true);
    }
  });

  it('the announcement starts when Kodee is 600 px below the row', () => {
    watch(round, shape, noSwarm, c.inputs, c.steps, (v, before) => {
      const a = v.announce;
      if (a !== null && (before.announce === null || before.announce.rowId !== a.rowId)) {
        const row = v.gateRows.find((r) => r.id === a.rowId)!;
        if (row.id > 0) expect(row.y - v.y).toBeLessThanOrEqual(600 * PX);
        if (row.id > 0) expect(row.y - before.y).toBeGreaterThan(600 * PX);
        expect(a.choices).toEqual(row.plates.map((p) => p.choice));
      }
    });
  });
});

describe('IDE bulb', () => {
  it('stands on the first row of every pair; after ideAtCorrect right plates on the next 3 rows; then on 1 row after each wrong', () => {
    for (const seed of [5, 6, 7, 8]) {
      const log = botRun({ seed, simVersion: 2 }, shape, noSwarm, 20000, { pick: 'random', seed }).log;
      let left = 0;
      let correct = 0;
      let unlocked = false;
      const seen = new Set<number>();
      for (const e of log) {
        const first = !seen.has(e.pairIndex);
        seen.add(e.pairIndex);
        expect(e.bulb).toBe(first || left > 0);
        if (!first && left > 0) left -= 1;
        if (e.right) {
          correct += 1;
          if (!unlocked && correct >= 2) {
            unlocked = true;
            left += 3;
          }
        } else if (unlocked) {
          left = Math.max(left, 1);
        }
      }
    }
  });
});

describe('Air', () => {
  it('POWER does nothing before Air is charged, and other power numbers are skipped', () => {
    const base = replay(round, shape, noSwarm, [[0, 1, 300]], 600, false);
    expect(replay(round, shape, noSwarm, [[0, 1, 300], [10, 2, 1]], 600, false)).toEqual(base);
    expect(replay(round, shape, noSwarm, [[0, 1, 300], [10, 2, 7], [20, 2, 0]], 600, false)).toEqual(base);
  });

  const e = botRun(round, shape, noSwarm, 20000, { air: true });

  it('charges after airAtCorrect right plates, then every airEveryCorrect', () => {
    const starts: number[] = [];
    watch(round, shape, noSwarm, e.inputs, e.steps, (v, before) => {
      if (v.events.some((x) => x.kind === 'airStart')) starts.push(v.gateLog.filter((g) => g.right).length);
      expect(v.air.charge).toBeLessThanOrEqual(v.air.need);
      void before;
    });
    expect(starts.length).toBeGreaterThan(2);
    expect(starts[0]).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < starts.length; i += 1) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(3);
  });

  it('an invented stair: at most one per row, never in the first row, never two rows in a row', () => {
    const rows = new Map<number, { fake: number; total: number }>();
    const periods: number[][] = [];
    watch(round, shape, noSwarm, e.inputs, e.steps, (v) => {
      if (v.events.some((x) => x.kind === 'airStart')) periods.push([]);
      for (const p of v.platforms) {
        if (p.kind !== 'stair' && p.kind !== 'fake') continue;
        let r = rows.get(p.y);
        if (!r) {
          r = { fake: 0, total: 0 };
          rows.set(p.y, r);
          periods.at(-1)!.push(p.y);
        }
      }
    });
    // Count each stair row once, from the first view that shows it whole.
    const seen = new Set<string>();
    watch(round, shape, noSwarm, e.inputs, e.steps, (v) => {
      for (const p of v.platforms) {
        if (p.kind !== 'stair' && p.kind !== 'fake') continue;
        const key = `${p.y}:${p.x}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const r = rows.get(p.y)!;
        r.total += 1;
        if (p.kind === 'fake') r.fake += 1;
      }
    });
    expect(periods.length).toBeGreaterThan(1);
    for (const ys of periods) {
      expect(ys.length).toBeGreaterThan(2);
      ys.forEach((y, i) => {
        const r = rows.get(y)!;
        expect(r.total).toBe(3);
        expect(r.fake).toBeLessThanOrEqual(1);
        if (i === 0) expect(r.fake).toBe(0);
        if (i > 0) expect(r.fake + rows.get(ys[i - 1]!)!.fake).toBeLessThanOrEqual(1);
      });
      expect(ys.some((y) => rows.get(y)!.fake === 1)).toBe(true);
    }
  });

  it('while Air lasts, and 600 px after, no new gate row', () => {
    let airFrom = -1;
    let endAnchor: number | null = null;
    const known = new Set<number>();
    let checked = 0;
    watch(round, shape, noSwarm, e.inputs, e.steps, (v) => {
      if (v.events.some((x) => x.kind === 'airStart')) {
        airFrom = v.step;
        endAnchor = null;
      }
      if (v.events.some((x) => x.kind === 'airEnd')) endAnchor = v.bestY;
      for (const r of v.gateRows) {
        if (known.has(r.id)) continue;
        known.add(r.id);
        if (airFrom >= 0) {
          expect(endAnchor, 'a row appeared while Air was on').not.toBeNull();
          expect(r.y).toBeGreaterThanOrEqual(endAnchor! + 600 * PX);
          checked += 1;
        }
      }
    });
    expect(checked).toBeGreaterThan(1);
  });

  it('a stair throws Kodee at 900 px/s; a fake one breaks under him', () => {
    let stairJumps = 0;
    let breaks = 0;
    watch(round, shape, noSwarm, e.inputs, e.steps, (v) => {
      if (v.events.some((x) => x.kind === 'land') && v.platforms.some((p) => p.kind === 'stair' && p.y === v.y && !p.gone)) {
        if (v.vy === 3840) stairJumps += 1;
      }
      if (v.events.some((x) => x.kind === 'fakeBreak')) breaks += 1;
    });
    expect(stairJumps).toBeGreaterThan(5);
    expect(breaks).toBe(0); // this bot steps around invented stairs
  });

  it('an invented stair breaks under the feet and Kodee falls to the stair row below', () => {
    let breaks = 0;
    let fellFrom: number | null = null;
    let drops = 0;
    for (const seed of [21, 22, 23]) {
      const r = { seed, simVersion: 2 };
      const t = botRun(r, shape, noSwarm, 20000, { air: true, trustFakes: true });
      watch(r, shape, noSwarm, t.inputs, t.steps, (v) => {
        if (v.events.some((x) => x.kind === 'fakeBreak')) {
          breaks += 1;
          expect(v.vy).toBeLessThan(0);
          const broken = v.platforms.find((p) => p.kind === 'fake' && p.gone && Math.abs(p.y - v.y) < 20 * PX)!;
          expect(broken).toBeDefined();
          fellFrom = broken.y;
        } else if (fellFrom !== null && v.events.some((x) => x.kind === 'land')) {
          if (fellFrom - v.y === 168 * PX) drops += 1;
          fellFrom = null;
        }
      });
    }
    expect(breaks).toBeGreaterThan(0);
    expect(drops).toBeGreaterThan(0);
  });
});

describe('swarm and protection', () => {
  it('the swarm starts after swarmStartMs, speeds up by 15 px/s every swarmStepEveryMs up to 360 px/s, and keeps its leash', () => {
    const c = botRun(round, shape, normal, 36000);
    let speeds = 0;
    const end = watch(round, shape, normal, c.inputs, c.steps, (v, before) => {
      if (v.step <= 900) expect(v.swarm).toBeNull();
      if (v.swarm === null) return;
      const elapsed = v.step - 1 - 900;
      // From the tuning file, so the test follows a change of numbers (Luka, 2026-12-06).
      const startU = (normal.swarmStartSpeed! * 64) / 15;
      const every = (normal.swarmStepEveryMs! * 3) / 50;
      const speed = Math.min(1536, startU + 64 * Math.floor(elapsed / every));
      expect(v.swarm.speed).toBe(speed);
      if (before.swarm && v.swarm.speed > before.swarm.speed) speeds += 1;
      expect(v.swarm.y).toBeGreaterThanOrEqual(v.bestY - 320 * PX);
    });
    expect(speeds).toBeGreaterThan(5);
    expect(end.alive).toBe(false);
    expect(end.swarm!.y).toBeGreaterThanOrEqual(end.y);
  });

  it('in the first 900 steps a fall returns Kodee to a platform; afterwards it ends the run', () => {
    const shallow = { ...noSwarm, worldAnchorBelowPx: 30 };
    const weave: Input[] = [];
    for (let k = 0; k < 3000; k += 6) weave.push([k, 1, (k * 37) % 1024]);
    let returns = 0;
    const end = watch(round, shape, shallow, weave, 3000, (v, before) => {
      if (v.step <= 900) expect(v.alive).toBe(true);
      // A return puts Kodee on the middle of the highest platform he touched.
      const onMiddle = v.platforms.some((p) => p.y === v.y && p.x + (p.w >> 1) === v.x);
      if (v.step <= 900 && onMiddle && v.y !== before.y + before.vy - 64 && v.events.some((x) => x.kind === 'land')) returns += 1;
    });
    expect(returns).toBeGreaterThan(0);
    expect(end.alive).toBe(false);
    expect(replay(round, shape, { ...shallow, graceMs: 0 }, weave, 900, false).alive).toBe(false);
  });
});

describe('CONTINUE', () => {
  const idle = botRun(round, shape, normal, 36000, { idle: true });
  const k = idle.result.fellAtStep!;

  it('after a fall, [k, 3, 0] and restore(k + 1), then N steps give the same hash as replay(..., true)', () => {
    expect(idle.result.alive).toBe(false);
    const inputs: Input[] = [[k, 3, 0]];
    const run = restore(round, shape, normal, inputs, k + 1);
    const v = view(run);
    expect(v.alive).toBe(true);
    expect(v.continueUsed).toBe(true);
    expect(v.events.map((x) => x.kind)).toContain('continue');
    const safe = v.platforms.find((p) => p.kind === 'continue')!;
    expect(safe.w).toBe(200 * PX);
    expect(safe.y).toBe(v.y);
    expect(v.swarm!.y).toBe(v.bestY - 320 * PX);
    expect(v.graceLeft).toBe(420); // 7 s after a revive (Luka, 2026-12-06; was 2 s)
    expect(result(run).fellAtStep).toBeNull();
    for (let n = 0; n < 900; n += 1) step(run, []);
    expect(result(run)).toEqual(replay(round, shape, normal, inputs, k + 1 + 900, true));
  });

  it('replay(..., false) ends at the fall step', () => {
    const r = replay(round, shape, normal, [[k, 3, 0]], k + 600, false);
    expect(r).toMatchObject({ alive: false, fellAtStep: k });
    expect(r.hash).toBe(replay(round, shape, normal, [], k + 600, true).hash);
  });

  it('CONTINUE in another step, or a second time, does nothing', () => {
    const none = replay(round, shape, normal, [], k + 600, true);
    expect(replay(round, shape, normal, [[k + 1, 3, 0]], k + 600, true)).toEqual(none);
    expect(replay(round, shape, normal, [[k - 1, 3, 0]], k + 600, true)).toEqual(none);
    const once = replay(round, shape, normal, [[k, 3, 0]], 36000, true);
    expect(once.alive).toBe(false);
    const k2 = once.fellAtStep!;
    expect(k2).toBeGreaterThan(k);
    expect(replay(round, shape, normal, [[k, 3, 0], [k2, 3, 0]], 36000, true)).toEqual(once);
  });
});

describe('maxHeight', () => {
  it('no run of 200 goes above maxHeight(steps), Air and CONTINUE included', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const r: RoundRef = { seed: seed * 7919, simVersion: 2 };
      const b = botRun(r, shape, normal, 36000, { pick: seed % 2 === 0 ? 'right' : 'random', air: seed % 3 !== 0, seed });
      expect(b.result.height).toBeLessThanOrEqual(maxHeight(b.steps, normal));
      if (seed % 4 === 0 && b.result.fellAtStep !== null) {
        const f = b.result.fellAtStep;
        const more = replay(r, shape, normal, [...b.inputs, [f, 3, 0]], f + 1200, true);
        expect(more.height).toBeLessThanOrEqual(maxHeight(f + 1200, normal));
      }
    }
  }, 120000);
});
