// Which of the two views the booth screen shows, and which table rows are
// lit (decision B in task 07). Pure: time and rows in, state out.
//
// - Without new rows the tower is on for 7 s, then the table for 3 s
//   (changed after review 07, round 1: was 5 s and 5 s).
// - A new row while the tower is on switches to the table at once, unless
//   the tower came back from a table that a new row forced; that tower
//   stays its full 7 s. So between two forced switches the tower is on for
//   at least 7 s, and in a crowd a new row waits at most 7 s plus one read.
// - A new row lights up for 3 s from the moment the table is visible. The
//   table stays until the newest light ends, but never past 6 s (its own
//   3 s plus one full light).

export const TOWER_MS = 7000;
export const TABLE_MS = 3000;
export const HIGHLIGHT_MS = 3000;
const MAX_TABLE_MS = TABLE_MS + HIGHLIGHT_MS;

export type View = 'tower' | 'table';

export interface RowLike {
  nick: string;
  height: number;
}

export interface Rotation {
  view: View;
  /** When the current view came on. */
  since: number;
  /** The current table was forced by a new row. */
  forced: boolean;
  /** The current tower may be cut short by a new row. */
  interruptible: boolean;
  /** New rows that wait for the table to come on. */
  pending: string[];
  /** Lit rows, and until when. */
  lit: string[];
  litUntil: number;
}

export function rowKey(r: RowLike): string {
  return `${r.height}\u0000${r.nick}`;
}

/**
 * Rows in `next` that were not in `prev`, counted as a multiset: two players
 * may share a nick and a height. The first read (prev null) lights nothing.
 */
export function newRows(prev: readonly RowLike[] | null, next: readonly RowLike[]): string[] {
  if (!prev) return [];
  const seen = new Map<string, number>();
  for (const r of prev) seen.set(rowKey(r), (seen.get(rowKey(r)) ?? 0) + 1);
  const out: string[] = [];
  for (const r of next) {
    const k = rowKey(r);
    const n = seen.get(k) ?? 0;
    if (n > 0) seen.set(k, n - 1);
    else out.push(k);
  }
  return out;
}

export function start(now: number): Rotation {
  return { view: 'tower', since: now, forced: false, interruptible: true, pending: [], lit: [], litUntil: 0 };
}

function showTable(s: Rotation, now: number, forced: boolean): Rotation {
  const lit = s.pending.length > 0 ? s.pending : [];
  return {
    view: 'table',
    since: now,
    forced,
    interruptible: s.interruptible,
    pending: [],
    lit,
    litUntil: lit.length > 0 ? now + HIGHLIGHT_MS : 0,
  };
}

function tableEnds(s: Rotation): number {
  return Math.max(s.since + TABLE_MS, Math.min(s.litUntil, s.since + MAX_TABLE_MS));
}

/** Moves the rotation to `now`, with the rows that arrived since the last call. */
export function advance(prev: Rotation, now: number, added: readonly string[]): Rotation {
  let s: Rotation = added.length > 0 ? { ...prev, pending: [...prev.pending, ...added] } : prev;

  if (s.view === 'table' && s.pending.length > 0 && now < s.since + MAX_TABLE_MS) {
    // Visible at once: light them now. A table that lit rows was forced by
    // them, so the tower after it is not cut short. Rows that come at or after
    // the 6 s cap stay pending for the next table (review 07, R1).
    s = { ...s, lit: [...(now < s.litUntil ? s.lit : []), ...s.pending], litUntil: now + HIGHLIGHT_MS, pending: [], forced: true };
  }

  // A sleeping tab can come back much later: walk the swaps, a bounded number of times.
  for (let i = 0; i < 8; i++) {
    if (s.view === 'tower') {
      if (s.pending.length > 0 && s.interruptible) {
        s = showTable(s, now, true);
      } else if (now - s.since >= TOWER_MS) {
        const at = s.since + TOWER_MS;
        s = showTable(s, Math.max(at, now - TABLE_MS), s.pending.length > 0);
        if (s.lit.length > 0) s = { ...s, litUntil: Math.max(s.litUntil, now + HIGHLIGHT_MS) };
      } else {
        break;
      }
    } else {
      const end = tableEnds(s);
      if (now < end) break;
      s = { ...s, view: 'tower', since: Math.max(end, now - TOWER_MS), interruptible: !s.forced, forced: false };
    }
  }
  return s;
}

/** Row keys lit at `now`. */
export function litAt(s: Rotation, now: number): Set<string> {
  return new Set(now < s.litUntil ? s.lit : []);
}

/** Share of the current view already shown, 0..1, for the progress line. */
export function progress(s: Rotation, now: number): number {
  const length = s.view === 'tower' ? TOWER_MS : tableEnds(s) - s.since;
  return Math.min(1, Math.max(0, (now - s.since) / length));
}
