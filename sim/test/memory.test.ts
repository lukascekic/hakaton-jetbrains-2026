// Remembering does not beat the gates (order 05-1, tests: "Pamćenje").
// On 200 seeds a player plays a round picking at random (bot b), then a second
// round of the same seed picking the places that were right in the first
// (bot d). On rows without the bulb the memory player must stay at or under
// 90%; the random player stays near chance (50% on two plates, 33% on three),
// and the right plate is not more often on one side.
//
// MEMORY_REPORT=<file> writes the numbers to that file.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configFor, shapeOf, type GateLogEntry } from '../src/index';
import { botRun } from './bot';

const shape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }] });
// Three plates are off in the tuning since 2026-12-06 (Luka: two answers at most); the mechanism stays, so this test turns it on.
const config = { ...configFor(2), threeGatesFromRow: 5 };
// 300 seeds: the two practice rows at the start of a round (no pair, always the bulb)
// leave fewer rows without the bulb per round.
const SEEDS = 300;

interface Tally { right: number; total: number }
const tally = (): Tally => ({ right: 0, total: 0 });
const add = (t: Tally, e: GateLogEntry): void => {
  t.total += 1;
  if (e.right) t.right += 1;
};
const share = (t: Tally): number => (t.total === 0 ? 0 : t.right / t.total);

describe('memory', () => {
  it('a second round of the same seed cannot be played from memory', () => {
    const memory = tally();
    const random2 = tally();
    const random3 = tally();
    const idle = tally();
    const side2 = [0, 0];
    const side3 = [0, 0, 0];
    for (let i = 1; i <= SEEDS; i += 1) {
      const round = { seed: Math.imul(i, 2654435761) | 0, simVersion: 2 };
      const first = botRun(round, shape, config, 36000, { pick: 'random', seed: i });
      first.log.forEach((e, n) => {
        // Where the right plate stands does not depend on the bulb: count every row.
        const right = first.rights[n]!;
        if (e.plates === 2) side2[right]! += 1;
        else side3[right]! += 1;
        if (e.bulb) return;
        add(e.plates === 2 ? random2 : random3, e);
      });
      const second = botRun(round, shape, config, 36000, { pick: 'memory', remember: first.rights, seed: i + 100000 });
      for (const e of second.log) if (!e.bulb) add(memory, e);
      for (const e of botRun(round, shape, config, 36000, { idle: true }).log) if (!e.bulb) add(idle, e);
    }
    const lines = [
      `memory (d), second round, rows without bulb: ${memory.right}/${memory.total} = ${(100 * share(memory)).toFixed(1)}%`,
      `random (b), two plates without bulb: ${random2.right}/${random2.total} = ${(100 * share(random2)).toFixed(1)}%`,
      `random (b), three plates without bulb: ${random3.right}/${random3.total} = ${(100 * share(random3)).toFixed(1)}%`,
      `idle (a), rows without bulb: ${idle.right}/${idle.total}`,
      `right plate position, two plates: left ${side2[0]}, right ${side2[1]}`,
      `right plate position, three plates: ${side3.join(' / ')}`,
    ];
    if (process.env.MEMORY_REPORT) writeFileSync(process.env.MEMORY_REPORT, `${lines.join('\n')}\n`);

    expect(memory.total).toBeGreaterThan(500);
    expect(share(memory)).toBeLessThanOrEqual(0.9);
    expect(share(random2)).toBeGreaterThan(0.42);
    expect(share(random2)).toBeLessThan(0.58);
    expect(share(random3)).toBeGreaterThan(0.25);
    expect(share(random3)).toBeLessThan(0.42);
    const n2 = side2[0]! + side2[1]!;
    expect(side2[0]! / n2).toBeGreaterThan(0.44);
    expect(side2[0]! / n2).toBeLessThan(0.56);
    const n3 = side3[0]! + side3[1]! + side3[2]!;
    for (const s of side3) expect(s / n3).toBeGreaterThan(0.25);
  }, 300000);
});
