// No two platforms overlap, and no platform stands in a gate band (review of
// task 05, item 6). Two platforms whose vertical zones (12 px of thickness
// plus at least 12 px of clearance) meet are at least 12 px apart sideways.
// A gate band runs across the whole world, so nothing stands within 12 px of it.
import { describe, expect, it } from 'vitest';
import { configFor, restore, shapeOf, step, view, type PackShape, type View } from '../src/index';
import { botRun } from './bot';

const PX = 256;
const THICK = 12 * PX;
const CLEAR = 12 * PX;
const shape: PackShape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }, { traps: [{}] }] });

/** Every overlap in one view, as text, keyed so the same pair counts once per run. */
export function overlaps(v: View): string[] {
  const live = v.platforms.filter((p) => !p.gone).sort((a, b) => a.y - b.y);
  const out: string[] = [];
  const at = (p: { x: number; y: number; w: number; kind: string }): string => `${p.kind}(${p.x / PX}..${(p.x + p.w) / PX} @ ${p.y / PX})`;
  for (let i = 0; i < live.length; i += 1) {
    const a = live[i]!;
    for (let j = i + 1; j < live.length && live[j]!.y - a.y < THICK + CLEAR; j += 1) {
      const b = live[j]!;
      if (a.x + a.w + CLEAR > b.x && b.x + b.w + CLEAR > a.x) out.push(`${at(a)} x ${at(b)}`);
    }
  }
  for (const r of v.gateRows) {
    for (const p of live) {
      if (p.y > r.y - CLEAR && p.y - THICK < r.y + r.bandH + CLEAR) out.push(`${at(p)} in band ${r.id} (${r.y / PX}..${(r.y + r.bandH) / PX})`);
    }
  }
  return out;
}

describe('platforms never overlap', () => {
  it('on 200 seeds and all three levels, with a bot that plays (gates, misses, Air, CONTINUE)', () => {
    const found = new Set<string>();
    let views = 0;
    for (const level of [1, 2, 3] as const) {
      const config = configFor(level);
      for (let i = 1; i <= 200; i += 1) {
        const seed = Math.imul(i, 2654435761) | 0;
        const round = { seed, simVersion: 3 };
        const look = (v: View): void => {
          views += 1;
          for (const o of overlaps(v)) found.add(`level ${level} seed ${seed}: ${o}`);
        };
        const b = botRun(round, shape, config, 6000, { pick: i % 2 === 0 ? 'right' : 'random', air: true, seed: i, watch: look });
        if (i % 5 === 0 && b.result.fellAtStep !== null) {
          const k = b.result.fellAtStep;
          const run = restore(round, shape, config, [...b.inputs, [k, 3, 0]], k + 1);
          look(view(run));
          for (let n = 0; n < 240; n += 1) {
            step(run, []);
            look(view(run));
          }
        }
      }
    }
    expect(views).toBeGreaterThan(100000);
    expect([...found].slice(0, 12), `${found.size} overlapping pairs`).toEqual([]);
  }, 300000);
});
