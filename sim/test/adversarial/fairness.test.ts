// Point 6: Right plate distribution across 500 seeds (no side bias on 2-plate
// or 3-plate rows), and a memory bot playing a second round of the same seed
// does not exceed 90% accuracy on rows without the IDE bulb.
import { describe, expect, it } from 'vitest';
import {
  configFor, createRun, shapeOf, step, view,
  type Input, type PackShape, type RoundRef,
} from '../../src/index';
import { botRun } from '../bot';

const SEEDS = 500;
const SHAPE: PackShape = shapeOf({
  pairs: [
    { traps: [{}] },
    { traps: [{}, {}] },
    { traps: [{}, {}] },
    { traps: [{}] },
    { traps: [{}, {}] },
    { traps: [{}, {}] },
  ],
});
// lead, 2026-12-06: three plates are off in the tuning (Luka: two answers at most); the mechanism is tested with them on.
const NORMAL = { ...configFor(2), threeGatesFromRow: 5 };

/**
 * Plays a round where the bot follows the IDE bulb when present, otherwise
 * uses `remember` (or random if none), with an optional small steering offset
 * (1 MOVE step = ~0.35 px) to simulate human-like non-identical timing/x.
 */
function memoryBotWithOffset(
  round: RoundRef,
  remember: readonly number[],
  moveOffset: number,
  maxSteps = 20000,
): { rightNoBulb: number; totalNoBulb: number } {
  const PX = 256;
  const run = createRun(round, SHAPE, NORMAL);
  const chosen = new Map<number, number>();
  let rowNo = 0;
  let lastLand = 0;

  for (let k = 0; k < maxSteps; k += 1) {
    const v = view(run);
    if (!v.alive) break;
    if (v.events.some((e) => e.kind === 'land')) lastLand = v.y;
    const now: Input[] = [];
    if (k % 6 === 0) {
      const live = v.platforms.filter((p) => !p.gone && p.kind !== 'fake' && p.y > Math.max(lastLand, v.bestY - 200 * PX));
      const lowest = live.reduce((m, p) => Math.min(m, p.y), Infinity);
      const nextRow = live.filter((p) => p.y === lowest);
      const near = nextRow.length > 0
        ? nextRow.reduce((b, p) => (Math.abs(p.x + (p.w >> 1) - v.x) < Math.abs(b.x + (b.w >> 1) - v.x) ? p : b))
        : v.platforms[v.platforms.length - 1]!;
      let target = near.x + (near.w >> 1);
      const row = v.gateRows.find((r) => r.plates.every((p) => p.state === 'idle'));
      if (row) {
        let pick = chosen.get(row.id);
        if (pick === undefined) {
          if (row.bulbPlate !== null) pick = row.bulbPlate;
          else if (remember[rowNo] !== undefined) pick = Math.min(remember[rowNo]!, row.plates.length - 1);
          else pick = 0;
          chosen.set(row.id, pick);
          rowNo += 1;
        }
        const trig = row.y + 46 * PX;
        const plate = row.plates[pick]!;
        if (lastLand >= trig - 130 * PX && lastLand < trig && v.y < trig) target = plate.x + (plate.w >> 1);
      }
      const moveVal = Math.max(0, Math.min(1023, Math.round(target / 90) + moveOffset));
      now.push([k, 1, moveVal]);
    }
    step(run, now);
  }

  let rightNoBulb = 0;
  let totalNoBulb = 0;
  for (const e of view(run).gateLog) {
    if (e.bulb) continue;
    totalNoBulb += 1;
    if (e.right) rightNoBulb += 1;
  }
  return { rightNoBulb, totalNoBulb };
}

describe('adversarial: right plate fairness and anti-memory across 500 seeds', () => {
  it('on 500 seeds the right plate is balanced across sides (row 0, all 2-plate rows, and all 3-plate rows)', () => {
    const row0Sides = [0, 0];
    const side2 = [0, 0];
    const side3 = [0, 0, 0];
    let memRight = 0;
    let memTotal = 0;

    for (let i = 1; i <= SEEDS; i += 1) {
      const round: RoundRef = { seed: Math.imul(i, 2654435761) | 0, simVersion: 2 };

      // Check initial row 0 position directly from createRun (pure seed).
      const initView = view(createRun(round, SHAPE, NORMAL));
      const row0 = initView.gateRows[0]!;
      expect(row0.plates.length).toBe(2);
      const r0Pos = row0.plates.findIndex((p) => p.choice === 0);
      row0Sides[r0Pos]! += 1;

      // Play round 1 randomly, record right positions.
      const first = botRun(round, SHAPE, NORMAL, 15000, { pick: 'random', seed: i });
      first.log.forEach((e, idx) => {
        const pos = first.rights[idx]!;
        if (e.plates === 2) side2[pos]! += 1;
        else side3[pos]! += 1;
      });

      // Play round 2 using memory from round 1.
      const second = botRun(round, SHAPE, NORMAL, 15000, { pick: 'memory', remember: first.rights, seed: i + 500000 });
      for (const e of second.log) {
        if (e.bulb) continue;
        memTotal += 1;
        if (e.right) memRight += 1;
      }
    }

    // Row 0 over 500 seeds: expect within [43%, 57%] (4+ sigma from 50%).
    const r0Share = row0Sides[0]! / SEEDS;
    expect(r0Share, `row 0 left share ${r0Share.toFixed(3)} (${row0Sides.join('/')})`).toBeGreaterThan(0.43);
    expect(r0Share, `row 0 left share ${r0Share.toFixed(3)} (${row0Sides.join('/')})`).toBeLessThan(0.57);

    // All 2-plate rows: within [45%, 55%].
    const n2 = side2[0]! + side2[1]!;
    expect(n2).toBeGreaterThan(2000);
    const s2Share = side2[0]! / n2;
    expect(s2Share, `2-plate left share ${s2Share.toFixed(3)} (${side2.join('/')})`).toBeGreaterThan(0.45);
    expect(s2Share, `2-plate left share ${s2Share.toFixed(3)} (${side2.join('/')})`).toBeLessThan(0.55);

    // All 3-plate rows: each of the 3 positions within [27%, 39%].
    const n3 = side3[0]! + side3[1]! + side3[2]!;
    expect(n3).toBeGreaterThan(300);
    for (let p = 0; p < 3; p += 1) {
      const sh = side3[p]! / n3;
      expect(sh, `3-plate pos ${p} share ${sh.toFixed(3)} (${side3.join('/')})`).toBeGreaterThan(0.27);
      expect(sh, `3-plate pos ${p} share ${sh.toFixed(3)} (${side3.join('/')})`).toBeLessThan(0.39);
    }

    // Memory bot on rows without bulb must stay <= 90% (and well below it).
    // lead, 2026-12-06: was 1500; with the bulb on every pair's first row (Luka) fewer rows are without it.
    // lead, 2026-12-06: tutorial rows 0 and 1 (Luka): was 1200; the two practice rows with the bulb leave fewer rows without it.
    expect(memTotal).toBeGreaterThan(800);
    const memShare = memRight / memTotal;
    expect(memShare, `memory bot hit rate ${(memShare * 100).toFixed(1)}% (${memRight}/${memTotal})`).toBeLessThanOrEqual(0.9);
  }, 180000);

  it('even after memorizing a perfect (all-right) first round, a second round with a 1-unit (~0.35 px) steering offset stays <= 90% on rows without bulb', () => {
    let right = 0;
    let total = 0;
    for (let i = 1; i <= 150; i += 1) {
      const round: RoundRef = { seed: Math.imul(i + 9000, 2654435761) | 0, simVersion: 2 };
      const perfect = botRun(round, SHAPE, NORMAL, 15000, { pick: 'right' });
      const second = memoryBotWithOffset(round, perfect.rights, 1, 15000);
      right += second.rightNoBulb;
      total += second.totalNoBulb;
    }
    expect(total).toBeGreaterThan(400);
    const share = right / total;
    expect(share, `jittered memory bot hit rate ${(share * 100).toFixed(1)}% (${right}/${total})`).toBeLessThanOrEqual(0.9);
  }, 120000);
});
