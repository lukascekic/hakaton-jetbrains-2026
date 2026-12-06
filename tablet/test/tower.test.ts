import { describe, expect, it } from 'vitest';
import { layout, MAX_SHOWN, sections, towerTop } from '../src/tower';

describe('tower', () => {
  it('the top is 1600 at least, else the highest height rounded up to 200', () => {
    expect(towerTop(null, [])).toBe(1600);
    expect(towerTop({ nick: 'a', height: 1290 }, [])).toBe(1600);
    expect(towerTop({ nick: 'a', height: 1601 }, [])).toBe(1800);
    expect(towerTop(null, [{ nick: 'b', height: 2450 }])).toBe(2600);
  });

  it('one section per 200 lines, and a single Air section above 2000', () => {
    const s = sections(3000);
    expect(s.filter((x) => x.ide >= 0)).toHaveLength(10);
    expect(s.filter((x) => x.ide < 0)).toEqual([{ start: 2000, size: 1000, ide: -1 }]);
    expect(sections(1600)).toHaveLength(8);
  });

  it('draws at most 12 players, the highest, and counts the rest', () => {
    const tower = Array.from({ length: 50 }, (_, i) => ({ nick: `p${i}`, height: i * 10 }));
    const { placed, more } = layout(tower);
    expect(placed).toHaveLength(MAX_SHOWN);
    expect(more).toBe(38);
    expect(Math.min(...placed.map((p) => p.height))).toBe(380);
  });

  it('neighbours never share a pose, and the layout is the same for the same input', () => {
    const tower = Array.from({ length: 12 }, (_, i) => ({ nick: 'Kodee-1', height: i * 50 }));
    const a = layout(tower);
    for (let i = 1; i < a.placed.length; i++) expect(a.placed[i].pose).not.toBe(a.placed[i - 1].pose);
    expect(layout(tower)).toEqual(a);
  });

  it('an empty tower draws nothing', () => {
    expect(layout([])).toEqual({ placed: [], more: 0 });
  });
});
