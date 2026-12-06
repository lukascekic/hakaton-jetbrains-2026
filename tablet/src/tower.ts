// Tower layout for the booth screen (docs/dizajn.md, section 5): every 200
// lines is one section, one JetBrains IDE; above 2000 one Air section. The
// top is max(1600, the highest height rounded up to 200). At most 12 players
// are drawn, the highest ones; the rest are a number. Pure: no DOM.

export const SECTION = 200;
export const AIR_FROM = 2000;
export const MIN_TOP = 1600;
export const MAX_SHOWN = 12;

export interface Climber {
  nick: string;
  height: number;
}

export interface Section {
  start: number;
  /** Lines this section covers. */
  size: number;
  /** Index into IDES, or -1 for the Air section. */
  ide: number;
}

export interface Placed {
  nick: string;
  height: number;
  /** Left edge in % of the code area. */
  left: number;
  /** Index into the pose list. */
  pose: number;
  /** Tilt in degrees. */
  tilt: number;
}

export const POSE_COUNT = 6;
// Left edges from the sketch, lowest player first, so neighbours alternate sides.
const LEFTS = [30, 4, 36, 6, 40, 4, 34, 8, 32, 6, 38, 2];

export function towerTop(record: Climber | null, tower: readonly Climber[]): number {
  let highest = record ? record.height : 0;
  for (const p of tower) highest = Math.max(highest, p.height);
  return Math.max(MIN_TOP, Math.ceil(Math.max(0, highest) / SECTION) * SECTION);
}

export function sections(top: number): Section[] {
  const out: Section[] = [];
  for (let start = 0; start < top; start += SECTION) {
    if (start >= AIR_FROM) {
      out.push({ start, size: top - start, ide: -1 });
      break;
    }
    out.push({ start, size: Math.min(SECTION, top - start), ide: start / SECTION });
  }
  return out;
}

/** Height as % of the axis, clamped to 0..100. */
export function pct(height: number, top: number): number {
  if (top <= 0) return 0;
  return Math.min(100, Math.max(0, (height / top) * 100));
}

export function nickHash(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return h;
}

export function layout(tower: readonly Climber[]): { placed: Placed[]; more: number } {
  // The 12 highest; on equal height the order from the server holds.
  const shown = tower
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.height - a.p.height || a.i - b.i)
    .slice(0, MAX_SHOWN)
    .sort((a, b) => a.p.height - b.p.height || a.i - b.i);
  let prev = -1;
  const placed = shown.map(({ p }, k) => {
    const h = nickHash(p.nick);
    let pose = h % POSE_COUNT;
    if (pose === prev) pose = (pose + 1) % POSE_COUNT; // neighbours never share a pose
    prev = pose;
    return { nick: p.nick, height: p.height, left: LEFTS[k] ?? 4, pose, tilt: (((h >>> 3) % 5) - 2) * 2.5 };
  });
  return { placed, more: Math.max(0, tower.length - MAX_SHOWN) };
}
