// Where things go on the game screen. Pure functions, no DOM: the drawing
// code, the input code and the tests all ask here.
//
// Two coordinate systems:
// - world px: the 360 px wide world of the simulation, y grows upward;
// - view px: the same scale, but y grows downward from the top of the screen.
//   The canvas transform maps view px to device px, so sizes copied from the
//   design sketches (360 px wide) can be used as they are.
import type { Pack } from '@hakaton/contract';
import type { SimConfig, View, ViewGateRow } from '@hakaton/sim';
import tuning from '../../../design/tuning.json' with { type: 'json' };

export const WORLD_W = tuning.world.widthPx;
export const LINE_PX = tuning.world.linePx;
/** Height of the IDE top bar. */
export const HUD_H = tuning.display.hudHeightPx;
/** The best height sits this far above the bottom edge (dizajn, section 1, "Kamera i pad"). */
export const ANCHOR_BELOW = tuning.world.anchorBelowPx;
/** The collapsed Problems panel that always shows at the bottom. */
export const PROBLEMS_BAR_H = 24;
export const AIR_SIZE = 62;
const AIR_RIGHT = 12;
const AIR_ABOVE_BAR = 12;
/** A touch this close to the AIR button still counts as the button. */
const AIR_SLOP = 8;
export const POPUP_FULL_H = 92;
export const POPUP_SMALL_H = 46;
export const ENEMY_TILE = 40;

/** Where the 360 px world lies on the canvas, in CSS px. */
export interface Field { left: number; width: number; height: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Camera {
  /** CSS px per world px. */
  scale: number;
  /** Height of the screen in view px. */
  viewH: number;
  /** World px at the bottom edge of the screen. */
  bottomY: number;
}

/**
 * The play field: the full width on a phone. A screen wider than that gets a
 * column, so the view is never shorter than the smallest supported one
 * (display.minViewHeightPx, 528 px of world).
 */
export function fieldFor(cssW: number, cssH: number): Field {
  const width = Math.max(1, Math.min(cssW, Math.floor((cssH * WORLD_W) / tuning.display.minViewHeightPx)));
  return { left: Math.round((cssW - width) / 2), width, height: Math.max(1, cssH) };
}

export function cameraFor(field: Field, bestPx: number): Camera {
  const scale = field.width / WORLD_W;
  return { scale, viewH: field.height / scale, bottomY: bestPx - ANCHOR_BELOW };
}

/** View y of a world height. */
export function screenY(cam: Camera, worldPx: number): number {
  return cam.viewH - (worldPx - cam.bottomY);
}

export function airButtonBox(viewH: number): Box {
  return { x: WORLD_W - AIR_RIGHT - AIR_SIZE, y: viewH - PROBLEMS_BAR_H - AIR_ABOVE_BAR - AIR_SIZE, w: AIR_SIZE, h: AIR_SIZE };
}

/** The thumb zone: the lower half of the screen. */
export function thumbZone(viewH: number): Box {
  return { x: 0, y: viewH / 2, w: WORLD_W, h: viewH / 2 };
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** What a touch at this view point starts. */
export function touchTarget(x: number, y: number, viewH: number): 'air' | 'steer' | 'none' {
  const air = airButtonBox(viewH);
  if (x >= air.x - AIR_SLOP && x <= air.x + air.w + AIR_SLOP && y >= air.y - AIR_SLOP && y <= air.y + air.h + AIR_SLOP) return 'air';
  return y >= viewH / 2 ? 'steer' : 'none';
}

/** The plates of one row, left to right, in view px. */
export function plateBoxes(row: ViewGateRow, cam: Camera, unit: number): Box[] {
  const top = screenY(cam, (row.y + row.bandH) / unit);
  return row.plates.map((p) => ({ x: p.x / unit, y: top, w: p.w / unit, h: row.bandH / unit }));
}

/** The red tile of the bug above a row. Its top edge is enemyAbovePx above the band. */
export function enemyBox(row: ViewGateRow, cam: Camera, unit: number, enemyAbovePx: number): Box {
  const top = screenY(cam, (row.y + row.bandH) / unit) - enemyAbovePx;
  return { x: WORLD_W / 2 - ENEMY_TILE / 2, y: top, w: ENEMY_TILE, h: ENEMY_TILE };
}

/**
 * Variant C in three steps (dizajn, section 2): the full popup while the row
 * is announced but not yet on screen, one line once the row is in the frame,
 * nothing after the row was passed.
 */
export type PopupStage = 'none' | 'full' | 'small';

export function popupStage(v: Pick<View, 'announce' | 'gateRows' | 'unit'>, cam: Camera): PopupStage {
  const a = v.announce;
  if (a === null) return 'none';
  const row = v.gateRows.find((r) => r.id === a.rowId);
  if (row === undefined) return 'full';
  if (row.plates.some((p) => p.state !== 'idle')) return 'none';
  // The world slides down the screen, so the bottom edge of the band comes in first.
  return screenY(cam, row.y / v.unit) > HUD_H ? 'small' : 'full';
}

export function popupBox(stage: PopupStage): Box | null {
  if (stage === 'none') return null;
  return { x: 40, y: HUD_H + 10, w: WORLD_W - 50, h: stage === 'full' ? POPUP_FULL_H : POPUP_SMALL_H };
}

/** What a plate or a quick-fix shows: a word, a small picture, or both. */
export interface ChipText { text: string; icon: string | null }
export interface EnemyText { icon: string; label: string; fixed: string }

const UNKNOWN_CHIP: ChipText = { text: '?', icon: null };

type PackPair = Pack['pairs'][number];

/**
 * The practice rows at the start of every round (sim TUTORIAL_ROWS, Luka,
 * 2026-12-06): pairIndex -1 is TUTORIAL[0], -2 is TUTORIAL[1]. No code yet,
 * only how a gate works: the bulb stands over the right plate.
 */
export const TUTORIAL: readonly PackPair[] = [
  { id: 'tutorial-true', enemy: { icon: 'maze', label: 'select true' }, right: { chip: 'true' }, traps: [{ chip: 'false', why: 'The task asks for true.' }], fixed: 'true', ask: '' },
  { id: 'tutorial-red', enemy: { icon: 'maze', label: 'select red' }, right: { chip: 'red' }, traps: [{ chip: 'blue', why: 'The task asks for red.' }], fixed: 'red', ask: '' },
];

function pairOf(pack: Pack | undefined, pairIndex: number): PackPair | undefined {
  if (pairIndex < 0) return TUTORIAL[-1 - pairIndex];
  const pairs = pack?.pairs;
  if (!Array.isArray(pairs) || pairs.length === 0) return undefined;
  return pairs[((pairIndex % pairs.length) + pairs.length) % pairs.length];
}

/** choice 0 is the right chip of the pair, 1..2 are its traps in pack order (ViewPlate.choice). */
export function chipFor(pack: Pack | undefined, pairIndex: number, choice: number): ChipText {
  const pair = pairOf(pack, pairIndex);
  if (pair === undefined) return UNKNOWN_CHIP;
  const chip = choice === 0 ? pair.right : pair.traps[choice - 1];
  if (chip === undefined) return UNKNOWN_CHIP;
  const text = chip.chip ?? '';
  const icon = chip.icon ?? null;
  return text === '' && icon === null ? UNKNOWN_CHIP : { text, icon };
}

export function enemyFor(pack: Pack | undefined, pairIndex: number): EnemyText {
  const pair = pairOf(pack, pairIndex);
  if (pair === undefined) return { icon: 'bomb', label: 'bug', fixed: '' };
  return { icon: pair.enemy.icon, label: pair.enemy.label, fixed: pair.fixed };
}

function num(config: SimConfig | undefined, key: string, fallback: number): number {
  const v = config?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Numbers the drawing needs from the flat sim config, with design/tuning.json as the fallback. */
export function drawNumbers(config: SimConfig | undefined): { enemyAbovePx: number; gainLines: number; minCenterPx: number; maxCenterPx: number } {
  const launch = num(config, 'gatesLaunchSpeed', tuning.gates.launchSpeed);
  const gravity = num(config, 'kodeeGravity', tuning.kodee.gravity);
  const line = num(config, 'worldLinePx', LINE_PX);
  return {
    enemyAbovePx: num(config, 'gatesEnemyAbovePx', tuning.gates.enemyAbovePx),
    // A launch from the trigger line rises v^2 / 2g px: 441 px, 36 lines.
    gainLines: gravity > 0 && line > 0 ? Math.floor((launch * launch) / (2 * gravity) / line) : 0,
    minCenterPx: num(config, 'kodeeMinCenterPx', tuning.kodee.minCenterPx),
    maxCenterPx: num(config, 'kodeeMaxCenterPx', tuning.kodee.maxCenterPx),
  };
}

// ---- platforms as pieces of code

/** Advance of one character of 13 px JetBrains Mono. */
export const CODE_CHAR_W = 7.8;
const CODE_PAD = 4;
const SNIPPETS: readonly (readonly string[])[] = [
  [], [], ['it'], ['x++', 'i=0'],
  ['go()', 'null', 'x++;'],
  ['y = 2', 'it.id', 'a + b', 'val x', 'f(42)'],
  ['x += 1', 'a to b', 'go(it)', 'val ok'],
  ['it.name', 'x?.name', '// todo', 'list[i]', '"kodee"', 'fun f()'],
  ['return x', 'print(x)', 'val n=42', 'x?.let{}', '// fixme'],
];
const APPROACH = 'fun go() {';
const GROUND = 'fun main() = kodee.jump()';
const CONTINUE = '// revived: keep going';

/** The decoration on a platform: up to 8 characters that fit its width, longer for the wide ones. */
export function snippetFor(kind: string, wPx: number, seed: number): string {
  const fit = Math.max(2, Math.floor((wPx - 2 * CODE_PAD) / CODE_CHAR_W));
  if (kind === 'continue') return CONTINUE.slice(0, fit);
  if (fit >= GROUND.length) return GROUND;
  if (fit >= APPROACH.length) return APPROACH;
  const group = SNIPPETS[Math.min(8, fit)]!;
  return group[Math.abs(seed | 0) % group.length]!;
}

export type CodeToken = { text: string; kind: 'kw' | 'str' | 'num' | 'fn' | 'cmt' | 'code' };

/** One pass over the text, as kt() in design/ekrani-igra.html. */
export function tokenize(text: string): CodeToken[] {
  const re = /(\/\/.*$)|("[^"]*")|\b(val|var|fun|return|when|if|else|package|it|null|to)\b|\b(\d+)\b|\b([A-Za-z_]\w*)(?=\()/g;
  const out: CodeToken[] = [];
  let last = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), kind: 'code' });
    out.push({ text: m[0], kind: m[1] ? 'cmt' : m[2] ? 'str' : m[3] ? 'kw' : m[4] ? 'num' : 'fn' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kind: 'code' });
  return out;
}

/** Ease-out for the 80 to 120 ms moves of popup, panel and buttons: fast first, slow at the end. */
export function easeOut(t: number): number {
  const u = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return 1 - (1 - u) * (1 - u) * (1 - u);
}
