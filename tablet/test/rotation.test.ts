import { describe, expect, it } from 'vitest';
import { advance, HIGHLIGHT_MS, litAt, newRows, progress, rowKey, start, TABLE_MS, TOWER_MS, type Rotation } from '../src/rotation';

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

describe('rotation, decision B (tower 7 s, table 3 s)', () => {
  it('without new rows the tower is on for 7 s, then the table for 3 s', () => {
    let s = start(0);
    s = run(s, 0, TOWER_MS - 100);
    expect(s.view).toBe('tower');
    s = run(s, TOWER_MS, TOWER_MS);
    expect(s.view).toBe('table');
    s = run(s, TOWER_MS + 100, TOWER_MS + TABLE_MS - 100);
    expect(s.view).toBe('table');
    s = run(s, TOWER_MS + TABLE_MS, TOWER_MS + TABLE_MS);
    expect(s.view).toBe('tower');
    s = run(s, TOWER_MS + TABLE_MS + 100, 2 * TOWER_MS + TABLE_MS - 100);
    expect(s.view).toBe('tower');
    s = run(s, 2 * TOWER_MS + TABLE_MS, 2 * TOWER_MS + TABLE_MS);
    expect(s.view).toBe('table');
  });

  it('the progress line fills over each view in its own length', () => {
    let s = run(start(0), 0, 3500);
    expect(progress(s, 3500)).toBeCloseTo(0.5);
    s = run(s, 3600, TOWER_MS + 1500);
    expect(s.view).toBe('table');
    expect(progress(s, TOWER_MS + 1500)).toBeCloseTo(0.5);
  });

  it('in a quiet hall a new row switches to the table at once and lights for 3 s', () => {
    let s = run(start(0), 0, 1000);
    s = advance(s, 1100, [rowKey(A)]);
    expect(s.view).toBe('table');
    expect(litAt(s, 1100).has(rowKey(A))).toBe(true);
    expect(litAt(s, 1100 + HIGHLIGHT_MS).has(rowKey(A))).toBe(false);
  });

  it('the tower after a forced table stays its full 7 s; the next row waits, at most 7 s', () => {
    let s = advance(start(0), 0, [rowKey(A)]); // forced at once
    s = run(s, 100, TABLE_MS); // the forced table ends at 3 s
    expect(s.view).toBe('tower');
    const back = s.since;
    s = advance(s, back + 100, [rowKey(B)]);
    expect(s.view).toBe('tower'); // not cut short
    s = run(s, back + 200, back + TOWER_MS - 100);
    expect(s.view).toBe('tower'); // not after 5 s either (Luka and Jana chose 7 s)
    s = advance(s, back + TOWER_MS, []);
    expect(s.view).toBe('table');
    expect(litAt(s, back + TOWER_MS).has(rowKey(B))).toBe(true);
  });

  it('a row that arrives while the table is on lights at once', () => {
    let s = run(start(0), 0, TOWER_MS); // normal table at 7 s
    expect(s.view).toBe('table');
    s = advance(s, TOWER_MS + 1000, [rowKey(C)]);
    expect(litAt(s, TOWER_MS + 1000).has(rowKey(C))).toBe(true);
  });

  it('the table stays while a row is lit, but never past 6 s', () => {
    let s = run(start(0), 0, TOWER_MS); // table from 7 s, its own end at 10 s, cap at 13 s
    s = advance(s, 9_500, [rowKey(C)]); // lit until 12.5 s
    s = run(s, 9_600, 12_900, { 12_000: [rowKey(A)] }); // lit until 15 s, past the cap
    expect(s.view).toBe('table');
    s = advance(s, 13_000, []);
    expect(s.view).toBe('tower');
  });

  it('in a crowd the tower is on at least 7 s between two forced switches, and no row waits more than 7 s', () => {
    let s = start(0);
    let towerSince = 0;
    let lastForcedTowerEnd = -Infinity;
    const waiting = new Map<string, number>();
    for (let t = 0; t <= 60_000; t += 100) {
      const before = s.view;
      const added = t % 800 === 0 ? [`${t}\u0000p`] : [];
      for (const k of added) waiting.set(k, t);
      s = advance(s, t, added);
      if (before === 'table' && s.view === 'tower') towerSince = t;
      if (before === 'tower' && s.view === 'table') {
        if (lastForcedTowerEnd > -Infinity) expect(t - towerSince).toBeGreaterThanOrEqual(TOWER_MS);
        lastForcedTowerEnd = t;
      }
      for (const k of litAt(s, t)) {
        const since = waiting.get(k);
        if (since !== undefined) {
          expect(t - since).toBeLessThanOrEqual(TOWER_MS);
          waiting.delete(k);
        }
      }
      for (const since of waiting.values()) expect(t - since).toBeLessThanOrEqual(TOWER_MS);
    }
  });

  // Review 07, R1: a row at or after the table's cap was swallowed and never lit.
  it('a row that arrives when the table hits its 6 s cap waits for the next table and lights there', () => {
    let s = run(start(0), 0, TOWER_MS); // normal table from 7 s
    s = advance(s, 9_500, [rowKey(A)]); // lit until 12.5 s, so the table ends there
    s = advance(s, 13_050, [rowKey(C)]); // after the table's end
    expect(s.view).toBe('tower');
    expect(s.pending).toEqual([rowKey(C)]);
    s = run(s, 13_100, 19_400);
    expect(s.view).toBe('tower'); // the table lit rows, so this tower runs its full 7 s
    s = advance(s, 19_500, []);
    expect(s.view).toBe('table');
    expect(litAt(s, 19_500).has(rowKey(C))).toBe(true);
    expect(litAt(s, 19_500 + HIGHLIGHT_MS - 100).has(rowKey(C))).toBe(true);
  });

  it('a row exactly at the 6 s cap of a busy table is not swallowed', () => {
    let s = run(start(0), 0, TOWER_MS); // table from 7 s, cap at 13 s
    s = advance(s, 9_000, [rowKey(A)]);
    s = advance(s, 11_000, [rowKey(B)]); // lit until 14 s, past the cap
    s = advance(s, 13_000, [rowKey(C)]); // exactly at the cap
    expect(s.view).toBe('tower');
    expect(s.pending).toEqual([rowKey(C)]);
    s = run(s, 13_100, 20_000);
    expect(s.view).toBe('table');
    expect(litAt(s, 20_000).has(rowKey(C))).toBe(true);
  });

  it('a row that arrives with a tab waking past the 6 s cap is not lost', () => {
    let s = run(start(0), 0, TOWER_MS);
    s = advance(s, 9_500, [rowKey(A)]);
    s = advance(s, 13_500, [rowKey(C)]);
    expect(s.pending).toEqual([rowKey(C)]);
    s = run(s, 13_600, 19_600);
    expect(litAt(s, 19_600).has(rowKey(C))).toBe(true);
  });

  it('a sleeping tab that wakes up much later does not loop', () => {
    const s = advance(start(0), 10 * 60_000, []);
    expect(['tower', 'table']).toContain(s.view);
  });
});
