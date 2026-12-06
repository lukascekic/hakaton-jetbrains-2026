import { describe, expect, it } from 'vitest';
import { advance, HIGHLIGHT_MS, litAt, newRows, rowKey, start, VIEW_MS, type Rotation } from '../src/rotation';

const A = { nick: 'Ana', height: 500 };
const B = { nick: 'Bo', height: 400 };
const C = { nick: 'Cy', height: 300 };

/** Runs the rotation in 100 ms steps from `from` to `to`, with rows arriving at given times. */
function run(s: Rotation, from: number, to: number, arrivals: Record<number, string[]> = {}): Rotation {
  for (let t = from; t <= to; t += 100) s = advance(s, t, arrivals[t] ?? []);
  return s;
}

describe('newRows', () => {
  it('the first read lights nothing', () => {
    expect(newRows(null, [A, B])).toEqual([]);
  });
  it('a rank change alone is not a new row', () => {
    expect(newRows([A, B], [B, A])).toEqual([]);
  });
  it('counts a multiset: a second player with the same nick and height is new', () => {
    expect(newRows([A], [A, A])).toEqual([rowKey(A)]);
  });
  it('a better height of the same player is new', () => {
    expect(newRows([A], [{ nick: 'Ana', height: 600 }])).toEqual([rowKey({ nick: 'Ana', height: 600 })]);
  });
});

describe('rotation, decision B', () => {
  it('without new rows the views swap strictly every 5 s', () => {
    let s = start(0);
    s = run(s, 0, VIEW_MS - 100);
    expect(s.view).toBe('tower');
    s = run(s, VIEW_MS, VIEW_MS);
    expect(s.view).toBe('table');
    s = run(s, VIEW_MS + 100, 2 * VIEW_MS - 100);
    expect(s.view).toBe('table');
    s = run(s, 2 * VIEW_MS, 2 * VIEW_MS);
    expect(s.view).toBe('tower');
  });

  it('in a quiet hall a new row switches to the table at once and lights for 3 s', () => {
    let s = run(start(0), 0, 1000);
    s = advance(s, 1100, [rowKey(A)]);
    expect(s.view).toBe('table');
    expect(litAt(s, 1100).has(rowKey(A))).toBe(true);
    expect(litAt(s, 1100 + HIGHLIGHT_MS).has(rowKey(A))).toBe(false);
  });

  it('the tower after a forced table stays its full 5 s; the next row waits, at most 5 s', () => {
    let s = advance(start(0), 0, [rowKey(A)]); // forced at once
    s = run(s, 100, VIEW_MS); // the forced table ends at 5 s
    expect(s.view).toBe('tower');
    const back = s.since;
    s = advance(s, back + 100, [rowKey(B)]);
    expect(s.view).toBe('tower'); // not cut short
    s = run(s, back + 200, back + VIEW_MS);
    expect(s.view).toBe('table');
    expect(litAt(s, back + VIEW_MS).has(rowKey(B))).toBe(true);
  });

  it('a row that arrives while the table is on lights at once', () => {
    let s = run(start(0), 0, VIEW_MS); // normal table at 5 s
    expect(s.view).toBe('table');
    s = advance(s, VIEW_MS + 1000, [rowKey(C)]);
    expect(litAt(s, VIEW_MS + 1000).has(rowKey(C))).toBe(true);
  });

  it('the table stays while a row is lit, but never past 8 s', () => {
    let s = run(start(0), 0, VIEW_MS); // table from 5 s
    s = advance(s, VIEW_MS + 4500, [rowKey(C)]); // lit until 12.5 s
    s = run(s, VIEW_MS + 4600, VIEW_MS + 7400);
    expect(s.view).toBe('table');
    s = run(s, VIEW_MS + 7500, VIEW_MS + 8000);
    expect(s.view).toBe('tower');
  });

  it('in a crowd the tower is on at least 5 s between two forced switches', () => {
    let s = start(0);
    let towerSince = 0;
    let lastForcedTowerEnd = -Infinity;
    for (let t = 0; t <= 60_000; t += 100) {
      const before = s.view;
      s = advance(s, t, t % 800 === 0 ? [`${t}\u0000p`] : []);
      if (before === 'table' && s.view === 'tower') towerSince = t;
      if (before === 'tower' && s.view === 'table') {
        if (lastForcedTowerEnd > -Infinity) expect(t - towerSince).toBeGreaterThanOrEqual(VIEW_MS);
        lastForcedTowerEnd = t;
      }
    }
  });

  it('a sleeping tab that wakes up much later does not loop', () => {
    const s = advance(start(0), 10 * 60_000, []);
    expect(['tower', 'table']).toContain(s.view);
  });
});
