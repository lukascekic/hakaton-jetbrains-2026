// Canvas 2D drawing of the game screen (order 05-2, dizajn sections 2 to 4 and
// 8): a Kotlin file open in a JetBrains IDE. Reads only the View, the pack and
// the events of the steps since the last frame; it never changes the run.
//
// Everything is drawn in view px (layout.ts): 360 px wide, y downward. One
// transform maps view px to device px, so sizes from the design sketches are
// used as they are.
import type { Pack } from '@hakaton/contract';
import type { SimEvent, View, ViewGateRow, ViewPlatform } from '@hakaton/sim';
import tuning from '../../../design/tuning.json' with { type: 'json' };
import { MONO, UI, type Assets } from './assets';
import { drawBulb, drawIcon, drawSquiggle, knownIcon } from './icons';
import {
  AIR_SIZE, airButtonBox, cameraFor, chipFor, easeOut, enemyFor, HUD_H, LINE_PX, plateBoxes, popupBox, popupStage,
  PROBLEMS_BAR_H, screenY, snippetFor, tokenize, WORLD_W, type Box, type Camera, type ChipText, type drawNumbers,
  type Field, type PopupStage,
} from './layout';

const C = {
  outside: '#141517',
  editor: '#1e1f22',
  chrome: '#2b2d30',
  panel: '#26282e',
  line: '#393b40',
  lineStrong: '#4a4d54',
  text: '#dfe1e5',
  code: '#bcbec4',
  dim: '#868a91',
  gutter: '#5a5e66',
  kw: '#cf8e6d',
  str: '#6aab73',
  num: '#2aacb8',
  fn: '#56a8f5',
  cmt: '#7a7e85',
  error: '#f75464',
  ok: '#5fad65',
  warn: '#f2c55c',
  select: '#2e436e',
  link: '#3574f0',
  kotlin: '#7f52ff',
} as const;
const TOKEN_COLOR: Record<string, string> = { kw: C.kw, str: C.str, num: C.num, fn: C.fn, cmt: C.cmt, code: C.code };

/** Effect lengths, ms (dizajn section 8: 80 to 120 ms curves; the fixed line shows half a second). */
const EASE_MS = 100;
const FLASH_MS = 160;
/** Kodee pops and tilts on a right plate; slower since Luka found it too fast (2026-12-06). */
const POP_MS = 360;
const GAIN_MS = 750;
const FIXED_MS = 500;
const ARROWS_MS = 700;
const BREAK_MS = 420;
/** The standing picture stays this long after a landing before the jumping one (was 140 ms; too fast, Luka). */
const LAND_SHOW_MS = 280;
/** At most three flashes a second (dizajn section 8, item 5). */
const FLASH_GAP_MS = 334;
/** Camera kick on a right plate: px in the direction of flight, eased back. */
const KICK_PX = 6;
const KICK_MS = 120;
/** The screen edge pulses this many steps before the swarm speeds up (half a second). */
const PULSE_STEPS = 30;

/** The protection counter on the Problems bar: whole seconds left, never 0 while it lasts. */
export function protectedLabel(stepsLeft: number): string {
  return `// protected ${Math.max(1, Math.ceil(stepsLeft / 60))} s`;
}

/** Dot-matrix letters, 5 columns by 7 rows, for the dotted "AIR" on the AIR button (Luka, 2026-12-06). */
const DOT_ROWS = 7;
const DOT_GLYPHS: Record<string, readonly string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
};

/** The lit dots of a text in DOT_GLYPHS, one empty column between letters. */
export function dotMatrix(text: string): { cols: number; on: [number, number][] } {
  const on: [number, number][] = [];
  let col = 0;
  for (const ch of text) {
    const g = DOT_GLYPHS[ch];
    if (g === undefined) continue;
    g.forEach((row, r) => [...row].forEach((c, i) => { if (c === '#') on.push([col + i, r]); }));
    col += 6;
  }
  return { cols: Math.max(0, col - 1), on };
}

/** Kodee's figure is this tall on screen (docs/dizajn.md §3: about 50 px), whatever the picture. */
const KODEE_FIGURE_H = 50;
/** Pictures are measured once at this size. */
const FIGURE_RASTER = 256;

/**
 * The official pictures (kodee-regular 150x150, kodee-jumping 800x800) hold
 * the figure at different sizes and places inside their square. Drawn into the
 * same box, a change of picture made Kodee jump and resize. Each picture is
 * measured once: its figure box (non-transparent pixels) is drawn at the same
 * height, feet at the bottom, centred on the figure.
 */
interface Figure { readonly src: CanvasImageSource; readonly sx: number; readonly sy: number; readonly sw: number; readonly sh: number }
const figures = new WeakMap<HTMLImageElement, Figure>();

export function figureBox(alpha: Uint8ClampedArray, n: number): { x0: number; y0: number; w: number; h: number } | null {
  let x0 = n;
  let y0 = n;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (alpha[(y * n + x) * 4 + 3]! > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < x0 ? null : { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function figureOf(img: HTMLImageElement): Figure {
  const known = figures.get(img);
  if (known !== undefined) return known;
  const n = FIGURE_RASTER;
  let fig: Figure = { src: img, sx: 0, sy: 0, sw: img.naturalWidth || n, sh: img.naturalHeight || n };
  try {
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (g !== null) {
      g.drawImage(img, 0, 0, n, n);
      const box = figureBox(g.getImageData(0, 0, n, n).data, n);
      if (box !== null) fig = { src: c, sx: box.x0, sy: box.y0, sw: box.w, sh: box.h };
    }
  } catch {
    // A picture that cannot be measured is drawn whole.
  }
  figures.set(img, fig);
  return fig;
}
const CODE_TILE_H = 22;
const PLAIN_BAR_H = tuning.platforms.thicknessPx;
const STAIR_X = [tuning.air.marginPx, tuning.air.marginPx + tuning.air.stairWidthPx + tuning.air.columnGapPx,
  tuning.air.marginPx + 2 * (tuning.air.stairWidthPx + tuning.air.columnGapPx)];

/** JetBrains Mono joins "?." and "!!" into ligatures; a zero-width non-joiner between the characters stops that. */
export function noLigatures(text: string): string {
  return [...text].join('‌');
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export interface FrameState {
  v: View;
  /** Events of every step run since the last frame. */
  events: readonly SimEvent[];
  now: number;
  airPending: boolean;
  /** Show "// drag to steer" until the first drag. */
  steerHint: boolean;
  fpsText: string | null;
}

export type Numbers = ReturnType<typeof drawNumbers>;

interface Break { x: number; y: number; w: number; at: number }

export class Renderer {
  private field: Field = { left: 0, width: 1, height: 1 };
  private dpr = 1;
  cam: Camera = { scale: 1, viewH: 1, bottomY: 0 };
  /** The popup box drawn in the last frame (view px), or null. */
  popup: Box | null = null;
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private spriteEpoch = -1;
  // effects
  private readonly hitAt = new Map<number, number>();
  private readonly flashAt = new Map<number, number>();
  private popAt = -1e9;
  private gainAt = -1e9;
  private arrowsAt = -1e9;
  private landAt = -1e9;
  private airPressAt = -1e9;
  private readonly breaks: Break[] = [];
  private readonly goneSeen = new Set<string>();
  private panelTop: number | null = null;
  private panelFrom = 0;
  private panelAnimAt = -1e9;
  private popupStageShown: PopupStage = 'none';
  private popupFromH = 0;
  private popupAt = -1e9;
  private lastPopupBox: Box | null = null;
  private lastFlash = -1e9;
  private kickAt = -1e9;
  /** Passed enemies, kept as a check next to the line number (item 7): row id to world px. */
  private readonly marks = new Map<number, number>();

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly assets: Assets,
    private readonly pack: Pack | undefined,
    private readonly nums: Numbers,
    private readonly platformCode: boolean,
    /** prefers-reduced-motion: no camera kick. */
    private readonly reducedMotion = false,
  ) {}

  resize(field: Field, dpr: number): void {
    this.field = field;
    if (dpr !== this.dpr) this.sprites.clear();
    this.dpr = dpr;
  }

  /** The AIR button was touched: it answers in the same frame. */
  pressAir(now: number): void {
    this.airPressAt = now;
  }

  private takeEvents(v: View, events: readonly SimEvent[], now: number): void {
    for (const e of events) {
      if (e.kind === 'hit') {
        if (e.rowId !== undefined) {
          this.hitAt.set(e.rowId, now);
          this.flash(e.rowId, now);
        }
        this.popAt = now;
        this.gainAt = now;
        if (!this.reducedMotion) this.kickAt = now;
      } else if (e.kind === 'miss') {
        if (e.rowId !== undefined) this.flash(e.rowId, now);
        this.arrowsAt = now;
      } else if (e.kind === 'land') {
        this.landAt = now;
      }
    }
    for (const p of v.platforms) {
      if (p.kind !== 'fake' || !p.gone) continue;
      const key = `${p.x}:${p.y}`;
      if (this.goneSeen.has(key)) continue;
      this.goneSeen.add(key);
      this.breaks.push({ x: p.x / v.unit, y: p.y / v.unit, w: p.w / v.unit, at: now });
    }
    if (this.goneSeen.size > 200) this.goneSeen.clear();
    while (this.breaks.length > 0 && now - this.breaks[0]!.at > BREAK_MS) this.breaks.shift();
    if (this.hitAt.size > 50) this.hitAt.clear();
    if (this.flashAt.size > 50) this.flashAt.clear();
    for (const row of v.gateRows) {
      if (row.plates.some((p) => p.state === 'right')) this.marks.set(row.id, (row.y + row.bandH) / v.unit + this.nums.enemyAbovePx - 20);
    }
    if (this.marks.size > 40) this.marks.delete(this.marks.keys().next().value!);
  }

  private flash(rowId: number, now: number): void {
    if (now - this.lastFlash < FLASH_GAP_MS) return;
    this.lastFlash = now;
    this.flashAt.set(rowId, now);
  }

  draw(s: FrameState): void {
    const { v, now } = s;
    const ctx = this.ctx;
    if (this.spriteEpoch !== this.assets.epoch) {
      this.sprites.clear();
      this.spriteEpoch = this.assets.epoch;
    }
    this.takeEvents(v, s.events, now);
    const cam = cameraFor(this.field, v.bestY / v.unit);
    this.cam = cam;
    const k = cam.scale * this.dpr;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = C.outside;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(k, 0, 0, k, this.field.left * this.dpr, 0);
    ctx.fillStyle = C.editor;
    ctx.fillRect(0, 0, WORLD_W, cam.viewH);

    // the world layers move with the camera kick; panels and the top bar do not
    const kt = (now - this.kickAt) / KICK_MS;
    const kick = kt >= 0 && kt < 1 ? KICK_PX * (1 - easeOut(kt)) : 0;
    ctx.save();
    ctx.translate(0, kick);
    this.drawGutter(cam);
    this.drawPlatforms(v, cam, k);
    this.drawBreaks(cam, now);
    for (const row of v.gateRows) this.drawRow(row, v, cam, now);
    this.drawAgents(v);
    this.drawKodee(v, cam, now);
    ctx.restore();
    if (s.steerHint) {
      ctx.font = `400 13px ${MONO}`;
      ctx.fillStyle = C.gutter;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('// drag to steer', 42, cam.viewH - PROBLEMS_BAR_H - 40);
    }
    this.drawPopup(v, cam, now);
    this.drawProblems(v, cam, now);
    this.drawPulse(v, cam);
    this.drawAirButton(v, cam, now, s.airPending);
    this.drawTopBar(v);
    if (s.fpsText !== null) {
      ctx.font = `700 13px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const w = ctx.measureText(s.fpsText).width;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(WORLD_W - w - 14, HUD_H + 4, w + 10, 18);
      ctx.fillStyle = C.warn;
      ctx.fillText(s.fpsText, WORLD_W - 9, HUD_H + 7);
    }
  }

  /** Item 6: the screen edge pulses for half a second before the swarm speeds up. */
  private drawPulse(v: View, cam: Camera): void {
    const n = v.swarm?.nextStepIn ?? 0;
    if (n <= 0 || n > PULSE_STEPS) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.7 * Math.abs(Math.sin((Math.PI * n) / (PULSE_STEPS / 2)));
    ctx.strokeStyle = C.error;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, HUD_H + 2, WORLD_W - 4, cam.viewH - HUD_H - 4);
    ctx.restore();
  }

  // ---- gutter: line numbers are the height ruler

  private drawGutter(cam: Camera): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#2a2c30';
    ctx.fillRect(30, HUD_H, 1, cam.viewH - HUD_H);
    ctx.font = `400 10px ${MONO}`;
    ctx.fillStyle = C.gutter;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const bottomLine = Math.floor(cam.bottomY / LINE_PX);
    const topLine = Math.ceil((cam.bottomY + cam.viewH) / LINE_PX);
    for (let line = Math.ceil(bottomLine / 5) * 5; line <= topLine; line += 5) {
      if (line < 0) continue;
      const y = screenY(cam, line * LINE_PX);
      if (y < HUD_H + 6) continue;
      ctx.fillText(String(line), 24, y);
    }
    // item 7: every enemy passed through the right plate stays as a check by its line
    ctx.font = `700 12px ${MONO}`;
    ctx.fillStyle = C.ok;
    ctx.textAlign = 'left';
    for (const worldY of this.marks.values()) {
      const y = screenY(cam, worldY);
      if (y > HUD_H + 6 && y < cam.viewH) ctx.fillText('✓', 3, y);
    }
  }

  // ---- platforms: pieces of code, drawn once into sprites

  private platformSprite(kind: ViewPlatform['kind'], text: string, w: number, k: number): HTMLCanvasElement {
    const key = `${kind}|${text}|${w}|${k.toFixed(3)}`;
    let c = this.sprites.get(key);
    if (c !== undefined) return c;
    if (this.sprites.size > 400) this.sprites.clear();
    c = document.createElement('canvas');
    const h = kind === 'stair' || kind === 'fake' || this.platformCode ? CODE_TILE_H : PLAIN_BAR_H;
    c.width = Math.max(1, Math.ceil((w + 2) * k));
    c.height = Math.max(1, Math.ceil((h + 2) * k));
    const g = c.getContext('2d')!;
    g.scale(k, k);
    g.translate(1, 1);
    if (kind === 'stair' || kind === 'fake') {
      const fake = kind === 'fake';
      roundRect(g, 0.5, 0.5, w - 1, h - 1, 4);
      g.fillStyle = fake ? 'rgba(242,197,92,0.06)' : 'rgba(53,116,240,0.10)';
      g.fill();
      if (fake) {
        g.save();
        g.clip();
        g.strokeStyle = 'rgba(242,197,92,0.22)';
        g.lineWidth = 4;
        for (let x = -h; x < w + h; x += 12) {
          g.beginPath();
          g.moveTo(x, h);
          g.lineTo(x + h, 0);
          g.stroke();
        }
        g.restore();
      }
      g.setLineDash([3, 3]);
      g.strokeStyle = fake ? C.warn : C.lineStrong;
      g.lineWidth = 1;
      roundRect(g, 0.5, 0.5, w - 1, h - 1, 4);
      g.stroke();
      g.setLineDash([]);
      g.font = `italic 400 13px ${MONO}`;
      g.fillStyle = fake ? C.warn : C.dim;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, w / 2, h / 2 + 1, w - 6);
    } else if (this.platformCode) {
      roundRect(g, 0.5, 0.5, w - 1, h - 1, 4);
      g.fillStyle = kind === 'continue' ? '#25382a' : C.panel;
      g.fill();
      g.strokeStyle = kind === 'continue' ? C.ok : C.line;
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = C.gutter;
      g.fillRect(2, h - 2, w - 4, 2);
      g.save();
      g.beginPath();
      g.rect(4, 0, w - 8, h);
      g.clip();
      g.font = `400 13px ${MONO}`;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.globalAlpha = 0.85;
      let x = 6;
      for (const t of tokenize(text)) {
        g.fillStyle = TOKEN_COLOR[t.kind] ?? C.code;
        g.fillText(t.text, x, h / 2);
        x += g.measureText(t.text).width;
      }
      g.restore();
    } else {
      roundRect(g, 0, 0, w, h, 3);
      g.fillStyle = kind === 'continue' ? '#25382a' : C.select;
      g.fill();
      g.fillStyle = kind === 'continue' ? C.ok : C.link;
      g.fillRect(2, 0, w - 4, 2);
    }
    this.sprites.set(key, c);
    return c;
  }

  private drawPlatforms(v: View, cam: Camera, k: number): void {
    const ctx = this.ctx;
    for (const p of v.platforms) {
      if (p.gone) continue;
      const top = screenY(cam, p.y / v.unit);
      if (top > cam.viewH + 4 || top < -CODE_TILE_H) continue;
      const x = p.x / v.unit;
      const w = Math.max(8, Math.round(p.w / v.unit));
      let text = '';
      if (p.kind === 'stair') {
        const col = Math.max(0, Math.min(2, Math.round((x - STAIR_X[0]!) / (STAIR_X[1]! - STAIR_X[0]!))));
        text = `// agent ${col + 1}`;
      } else if (p.kind === 'fake') {
        text = '?made up';
      } else if (this.platformCode) {
        text = snippetFor(p.kind, w, (p.y >> 8) ^ (p.x >> 10));
      }
      const sprite = this.platformSprite(p.kind, text, w, k);
      ctx.drawImage(sprite, x - 1, top - 1, sprite.width / k, sprite.height / k);
    }
  }

  private drawBreaks(cam: Camera, now: number): void {
    const ctx = this.ctx;
    for (const b of this.breaks) {
      const t = Math.min(1, (now - b.at) / BREAK_MS);
      const top = screenY(cam, b.y) + 40 * t * t;
      const half = b.w / 2;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = C.warn;
      ctx.fillStyle = 'rgba(242,197,92,0.15)';
      for (const side of [-1, 1]) {
        const cx = b.x + half / 2 + (side > 0 ? half : 0) + side * 10 * t;
        ctx.save();
        ctx.translate(cx, top + CODE_TILE_H / 2);
        ctx.rotate(side * 0.5 * t);
        ctx.fillRect(-half / 2, -CODE_TILE_H / 2, half - 2, CODE_TILE_H);
        ctx.strokeRect(-half / 2, -CODE_TILE_H / 2, half - 2, CODE_TILE_H);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // ---- gate rows: plates, the bug above, the fixed line or the right answer

  private drawChip(chip: ChipText, cx: number, cy: number, size: number, color: string): void {
    const ctx = this.ctx;
    ctx.font = `700 ${size}px ${MONO}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    const text = noLigatures(chip.text);
    if (chip.icon !== null && knownIcon(chip.icon)) {
      const iconSize = chip.text === '' ? size * 1.3 : size * 0.9;
      const tw = chip.text === '' ? 0 : ctx.measureText(text).width;
      const total = iconSize + (tw > 0 ? 6 + tw : 0);
      drawIcon(ctx, chip.icon, cx - total / 2, cy - iconSize / 2, iconSize, color);
      if (tw > 0) {
        ctx.textAlign = 'left';
        ctx.fillText(text, cx - total / 2 + iconSize + 6, cy + 1);
      }
    } else {
      ctx.fillText(text, cx, cy + 1);
    }
  }

  private drawRow(row: ViewGateRow, v: View, cam: Camera, now: number): void {
    const ctx = this.ctx;
    const boxes = plateBoxes(row, cam, v.unit);
    const bandTop = screenY(cam, (row.y + row.bandH) / v.unit);
    const enemyTop = bandTop - this.nums.enemyAbovePx;
    if (enemyTop > cam.viewH || bandTop + row.bandH / v.unit < 0) return;
    const passed = row.plates.some((p) => p.state !== 'idle');
    const missed = row.plates.some((p) => p.state === 'wrong');
    const flash = this.flashAt.get(row.id);
    const flashA = flash === undefined ? 0 : Math.max(0, 1 - (now - flash) / FLASH_MS);

    // the bug, or what became of it
    if (enemyTop < cam.viewH && enemyTop > -100) {
      const enemy = enemyFor(this.pack, row.pairIndex);
      const hit = this.hitAt.get(row.id);
      if (passed && !missed) {
        if (hit !== undefined && now - hit < FIXED_MS) this.drawFixed(enemy.fixed, enemyTop + 8, Math.min(1, (FIXED_MS - (now - hit)) / 120));
      } else {
        this.drawEnemy(enemy.icon, enemy.label, enemyTop);
        if (missed) this.drawAnswer(chipFor(this.pack, row.pairIndex, 0), enemyTop + 60);
      }
    }

    row.plates.forEach((p, i) => {
      const b = boxes[i]!;
      if (b.y > cam.viewH || b.y + b.h < 0) return;
      const color = p.state === 'right' ? C.ok : p.state === 'wrong' ? C.error : C.kotlin;
      const rgb = p.state === 'right' ? '95,173,101' : p.state === 'wrong' ? '247,84,100' : '127,82,255';
      ctx.save();
      if (p.state === 'faded') ctx.globalAlpha = 0.35;
      const grad = ctx.createLinearGradient(0, b.y + b.h, 0, b.y);
      grad.addColorStop(0, `rgba(${rgb},${p.state === 'right' || p.state === 'wrong' ? 0.42 : 0.34})`);
      grad.addColorStop(1, `rgba(${rgb},0.10)`);
      roundRect(ctx, b.x + 0.75, b.y + 0.75, b.w - 1.5, b.h - 1.5, 10);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color;
      ctx.stroke();
      // arrow up near the bottom: fly through
      ctx.beginPath();
      const ax = b.x + b.w / 2;
      const ay = b.y + b.h - 6;
      ctx.moveTo(ax - 9, ay);
      ctx.lineTo(ax, ay - 5);
      ctx.lineTo(ax + 9, ay);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      this.drawChip(chipFor(this.pack, row.pairIndex, p.choice), b.x + b.w / 2, b.y + b.h / 2 - 4, tuning.display.chipFontPx, C.text);
      if (row.bulbPlate === i && p.state === 'idle') drawBulb(ctx, b.x + 7, b.y + 6, 18, C.warn);
      if (p.state === 'right' || p.state === 'wrong') {
        ctx.font = `700 18px ${MONO}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillStyle = color;
        ctx.fillText(p.state === 'right' ? '✓' : '✕', b.x + b.w - 8, b.y + 6);
        if (flashA > 0) {
          // the same-frame answer: the plate flashes
          ctx.globalAlpha = flashA * 0.55;
          ctx.fillStyle = '#ffffff';
          roundRect(ctx, b.x, b.y, b.w, b.h, 10);
          ctx.fill();
        }
      }
      ctx.restore();
    });
  }

  private drawEnemy(icon: string, label: string, top: number): void {
    const ctx = this.ctx;
    ctx.font = `700 ${tuning.display.enemyLabelFontPx}px ${MONO}`;
    const text = noLigatures(label);
    const tw = Math.min(ctx.measureText(text).width, 170);
    const total = 40 + 8 + tw;
    const x = WORLD_W / 2 - total / 2;
    roundRect(ctx, x + 0.75, top + 0.75, 38.5, 38.5, 10);
    ctx.fillStyle = '#47262b';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.error;
    ctx.stroke();
    drawIcon(ctx, icon, x + 7, top + 7, 26, C.error);
    ctx.fillStyle = C.error;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 48, top + 20, 170);
    drawSquiggle(ctx, x, top + 43, total, C.error);
  }

  private drawFixed(fixed: string, top: number, alpha: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.font = `700 17px ${MONO}`;
    const text = noLigatures(fixed);
    const tw = Math.min(ctx.measureText(text).width, 300);
    const w = tw + 44;
    const x = WORLD_W / 2 - w / 2;
    roundRect(ctx, x, top, w, 32, 6);
    ctx.fillStyle = '#25382a';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.ok;
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = C.ok;
    ctx.fillText('✓', x + 12, top + 17);
    ctx.fillStyle = '#b9e3bd';
    ctx.fillText(text, x + 32, top + 17, 300);
    ctx.restore();
  }

  private drawAnswer(right: ChipText, top: number): void {
    const ctx = this.ctx;
    ctx.font = `700 17px ${MONO}`;
    const word = noLigatures(right.text);
    const hasIcon = right.icon !== null && knownIcon(right.icon);
    const arrow = '→ ';
    const aw = ctx.measureText(arrow).width;
    const w = aw + (hasIcon ? 22 : 0) + ctx.measureText(word).width + 24;
    const x = WORLD_W / 2 - w / 2;
    roundRect(ctx, x, top, w, 32, 6);
    ctx.fillStyle = 'rgba(30,31,34,0.92)';
    ctx.fill();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.text;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = C.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let tx = x + 12;
    ctx.fillText(arrow, tx, top + 17);
    tx += aw;
    if (hasIcon) {
      drawIcon(ctx, right.icon!, tx, top + 7, 18, C.text);
      tx += 22;
    }
    ctx.fillText(word, tx, top + 17);
  }

  // ---- Air: the agents writing the stairs

  private drawAgents(v: View): void {
    if (v.air.activeSteps <= 0) return;
    const ctx = this.ctx;
    ctx.font = `700 13px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.fn;
    STAIR_X.forEach((x, i) => {
      ctx.fillRect(x + 30, HUD_H + 56, 2, 16);
      ctx.fillText(`A${i + 1}`, x + 36, HUD_H + 64);
    });
  }

  // ---- Kodee

  private drawKodee(v: View, cam: Camera, now: number): void {
    const ctx = this.ctx;
    const cx = v.x / v.unit;
    const feet = screenY(cam, v.y / v.unit);
    const popT = (now - this.popAt) / POP_MS;
    const pop = popT >= 0 && popT < 1 ? 1 - easeOut(popT) : 0;
    const scale = 1 + 0.18 * pop;
    const tilt = -0.16 * pop;
    const standing = v.vy === 0 || now - this.landAt < LAND_SHOW_MS;
    const img = standing ? this.assets.images.regular ?? this.assets.images.jumping : this.assets.images.jumping ?? this.assets.images.regular;
    ctx.save();
    ctx.translate(cx, feet);
    ctx.rotate(tilt);
    ctx.scale(scale, scale);
    if (img !== null) {
      const f = figureOf(img);
      const w = (f.sw * KODEE_FIGURE_H) / f.sh;
      ctx.drawImage(f.src, f.sx, f.sy, f.sw, f.sh, -w / 2, -KODEE_FIGURE_H, w, KODEE_FIGURE_H);
    } else {
      // stand-in until the picture arrives
      roundRect(ctx, -18, -44, 36, 44, 10);
      ctx.fillStyle = C.kotlin;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-9, -32, 5, 8);
      ctx.fillRect(4, -32, 5, 8);
    }
    ctx.restore();

    const gt = (now - this.gainAt) / GAIN_MS;
    if (gt >= 0 && gt < 1 && this.nums.gainLines > 0) {
      ctx.save();
      ctx.globalAlpha = 1 - gt * gt;
      ctx.font = `700 15px ${MONO}`;
      ctx.fillStyle = C.ok;
      const right = cx > WORLD_W - 110;
      ctx.textAlign = right ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${this.nums.gainLines} lines`, right ? cx - 30 : cx + 30, feet - 60 - 24 * easeOut(gt));
      ctx.restore();
    }
  }

  // ---- variant C: the inspection popup

  private drawPopup(v: View, cam: Camera, now: number): void {
    const stage = popupStage(v, cam);
    const target = popupBox(stage);
    if (stage !== this.popupStageShown) {
      this.popupFromH = this.lastPopupBox?.h ?? 0;
      this.popupAt = now;
      this.popupStageShown = stage;
    }
    const t = easeOut((now - this.popupAt) / EASE_MS);
    let box: Box;
    let alpha = 1;
    if (target === null) {
      const last = this.lastPopupBox;
      this.popup = null;
      if (last === null || t >= 1) {
        this.lastPopupBox = null;
        return;
      }
      box = last;
      alpha = 1 - t;
    } else {
      const fromH = this.popupFromH > 0 ? this.popupFromH : target.h * 0.6;
      if (this.popupFromH === 0) alpha = t;
      box = { ...target, h: fromH + (target.h - fromH) * t };
      this.lastPopupBox = box;
      this.popup = target;
    }
    const a = v.announce;
    const pairIndex = a?.pairIndex ?? v.gateLog[v.gateLog.length - 1]?.pairIndex ?? 0;
    const enemy = enemyFor(this.pack, pairIndex);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(ctx, box.x + 2, box.y + 5, box.w, box.h, 8);
    ctx.fill();
    roundRect(ctx, box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 8);
    ctx.fillStyle = C.chrome;
    ctx.fill();
    ctx.strokeStyle = C.lineStrong;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    // head: the bug and its name
    const hx = box.x + 10;
    const hy = box.h < 60 ? box.y + box.h / 2 - 15 : box.y + 9;
    roundRect(ctx, hx + 0.75, hy + 0.75, 28.5, 28.5, 7);
    ctx.fillStyle = '#47262b';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.error;
    ctx.stroke();
    drawIcon(ctx, enemy.icon, hx + 5, hy + 5, 20, C.error);
    ctx.font = `700 ${tuning.display.enemyLabelFontPx}px ${MONO}`;
    ctx.fillStyle = C.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(noLigatures(enemy.label), hx + 38, hy + 16, box.w - 130);
    if (box.h >= 60 && a !== null) {
      ctx.font = `400 13px ${UI}`;
      ctx.fillStyle = C.dim;
      ctx.textAlign = 'right';
      ctx.fillText('pick a fix', box.x + box.w - 10, hy + 16);
      // the quick-fixes, in plate order
      const row = v.gateRows.find((r) => r.id === a.rowId);
      const n = Math.max(1, a.choices.length);
      const gap = 8;
      const fw = (box.w - 20 - gap * (n - 1)) / n;
      const fy = hy + 39;
      a.choices.forEach((choice, i) => {
        const fx = box.x + 10 + i * (fw + gap);
        roundRect(ctx, fx + 0.5, fy + 0.5, fw - 1, 29, 5);
        ctx.fillStyle = C.editor;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = C.lineStrong;
        ctx.stroke();
        this.drawChip(chipFor(this.pack, pairIndex, choice), fx + fw / 2, fy + 15, 19, C.text);
        if (row !== undefined && row.bulbPlate === i) drawBulb(ctx, fx + 3, fy + 3, 12, C.warn);
      });
    }
    ctx.restore();
  }

  // ---- the swarm: the Problems panel rising from the bottom

  private drawProblems(v: View, cam: Camera, now: number): void {
    const ctx = this.ctx;
    const minTop = cam.viewH - PROBLEMS_BAR_H;
    const target = Math.max(HUD_H, v.swarm === null ? minTop : Math.min(minTop, screenY(cam, v.swarm.y / v.unit)));
    if (this.panelTop === null) this.panelTop = target;
    if (this.panelTop - target > 24) {
      // a jump up (a wrong plate): an eased move instead of a cut
      this.panelFrom = this.panelTop;
      this.panelAnimAt = now;
    }
    this.panelTop = target;
    const t = (now - this.panelAnimAt) / EASE_MS;
    const top = t >= 0 && t < 1 ? this.panelFrom + (target - this.panelFrom) * easeOut(t) : target;
    const h = cam.viewH - top;
    ctx.fillStyle = '#2a1f21';
    ctx.fillRect(0, top, WORLD_W, h);
    ctx.fillStyle = '#33252a';
    ctx.fillRect(0, top, WORLD_W, PROBLEMS_BAR_H);
    // While the first-15-s protection (or the 2 s after a revive) lasts, a fall
    // puts Kodee back: the line is green, not red (Luka, 2026-12-06).
    const protectedSteps = v.graceLeft;
    ctx.fillStyle = protectedSteps > 0 ? C.ok : C.error;
    ctx.fillRect(0, top, WORLD_W, 2);
    ctx.font = `700 13px ${UI}`;
    ctx.fillStyle = C.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const my = top + 1 + PROBLEMS_BAR_H / 2;
    ctx.fillText('Problems', 10, my);
    const misses = v.gateLog.reduce((n, g) => n + (g.right ? 0 : 1), 0);
    const count = v.swarm === null ? misses : 96 + 3 * misses + Math.floor(v.step / 600);
    const label = String(count);
    ctx.font = `700 13px ${MONO}`;
    const cw = ctx.measureText(label).width + 12;
    const cx = 80;
    roundRect(ctx, cx, my - 8, cw, 16, 8);
    ctx.fillStyle = C.error;
    ctx.fill();
    ctx.fillStyle = C.editor;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx + cw / 2, my + 1);
    if (protectedSteps > 0) {
      ctx.font = `400 12px ${MONO}`;
      ctx.fillStyle = C.ok;
      ctx.textAlign = 'left';
      ctx.fillText(protectedLabel(protectedSteps), cx + cw + 12, my + 1);
    }
    const at = (now - this.arrowsAt) / ARROWS_MS;
    if (at >= 0 && at < 1) {
      ctx.font = `700 11px ${MONO}`;
      ctx.fillStyle = C.error;
      ctx.textAlign = 'right';
      ctx.globalAlpha = 1 - at * at;
      ctx.fillText('▲ ▲ ▲', WORLD_W - 12, my - 4 * easeOut(Math.min(1, at * 4)));
      ctx.globalAlpha = 1;
    }
    if (h > PROBLEMS_BAR_H + 14) {
      for (let i = 0; i < 9; i += 1) {
        const sy = top + PROBLEMS_BAR_H + 6 + ((i * 17) % Math.max(8, h - PROBLEMS_BAR_H - 16));
        if (sy > cam.viewH - 4) continue;
        drawSquiggle(ctx, 14 + ((i * 97) % 290), sy, 46, C.error);
      }
    }
  }

  // ---- AIR button

  /** "AIR" in dots, the dotted lettering of the Air brand, drawn by us (no font file). */
  private drawDotted(text: string, cx: number, cy: number, pitch: number): void {
    const ctx = this.ctx;
    const dots = dotMatrix(text);
    const w = (dots.cols - 1) * pitch;
    const h = (DOT_ROWS - 1) * pitch;
    const r = pitch * 0.42;
    ctx.beginPath();
    for (const [col, row] of dots.on) {
      const x = cx - w / 2 + col * pitch;
      const y = cy - h / 2 + row * pitch;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  private drawAirButton(v: View, cam: Camera, now: number, pending: boolean): void {
    const ctx = this.ctx;
    const b = airButtonBox(cam.viewH);
    const air = v.air;
    const active = air.activeSteps > 0;
    const charged = air.need > 0 && air.charge >= air.need;
    const pt = (now - this.airPressAt) / EASE_MS;
    const press = pt >= 0 && pt < 1 ? 1 - easeOut(pt) : 0;
    const s = 1 - 0.08 * press;
    const half = AIR_SIZE / 2;
    ctx.save();
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
    ctx.scale(s, s);
    roundRect(ctx, -half, -half, AIR_SIZE, AIR_SIZE, 16);
    if (active || charged) {
      const g = ctx.createLinearGradient(-half, half, half, -half);
      g.addColorStop(0, '#ff9419');
      g.addColorStop(0.43, '#ff021d');
      g.addColorStop(0.99, '#e600ff');
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = C.lineStrong;
    }
    ctx.fill();
    roundRect(ctx, -half + 2, -half + 2, AIR_SIZE - 4, AIR_SIZE - 4, 14);
    ctx.fillStyle = C.editor;
    ctx.fill();
    if (pending && !active) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = C.warn;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = active || charged ? '#ffffff' : C.dim;
    this.drawDotted('AIR', 0, -8, 2.5);
    ctx.font = `700 13px ${MONO}`;
    ctx.fillStyle = active || charged ? C.warn : C.dim;
    const sub = active ? `${Math.ceil(air.activeSteps / 60)} s`
      : charged ? '●●●'
        : air.need > 0 ? `${Math.min(air.charge, air.need)}/${air.need}` : '–';
    ctx.fillText(sub, 0, 11);
    ctx.restore();
  }

  // ---- the IDE top bar

  private drawTopBar(v: View): void {
    const ctx = this.ctx;
    ctx.fillStyle = C.chrome;
    ctx.fillRect(0, 0, WORLD_W, HUD_H);
    ctx.fillStyle = C.line;
    ctx.fillRect(0, HUD_H - 1, WORLD_W, 1);
    // JetBrains mark: the whole logo file, framed to its mark
    const jb = this.assets.images.jb;
    ctx.save();
    ctx.beginPath();
    ctx.rect(10, 9, 26, 26);
    ctx.clip();
    if (jb !== null && jb.naturalHeight > 0) {
      ctx.drawImage(jb, 10, 9, (26 * jb.naturalWidth) / jb.naturalHeight, 26);
    } else {
      const g = ctx.createLinearGradient(10, 35, 36, 9);
      g.addColorStop(0, '#ff9419');
      g.addColorStop(0.43, '#ff021d');
      g.addColorStop(0.99, '#e600ff');
      ctx.fillStyle = g;
      ctx.fillRect(10, 9, 26, 26);
      ctx.fillStyle = '#000';
      ctx.fillRect(14, 13, 18, 18);
    }
    ctx.restore();
    // the file tab
    const kt = this.assets.images.kotlin;
    if (kt !== null) ctx.drawImage(kt, 50, 15, 14, 14);
    else {
      ctx.fillStyle = C.kotlin;
      ctx.fillRect(50, 15, 14, 14);
    }
    ctx.font = `400 13px ${UI}`;
    ctx.fillStyle = C.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Main.kt', 70, 22);
    const tabEnd = 70 + ctx.measureText('Main.kt').width + 4;
    ctx.fillStyle = C.link;
    ctx.fillRect(46, HUD_H - 2, tabEnd - 46, 2);
    // Ln <height>, right aligned
    ctx.font = `700 15px ${MONO}`;
    const ln = String(v.height);
    const lnW = ctx.measureText(ln).width;
    ctx.textAlign = 'right';
    ctx.fillStyle = C.text;
    ctx.fillText(ln, WORLD_W - 10, 23);
    ctx.font = `400 13px ${MONO}`;
    ctx.fillStyle = C.dim;
    ctx.fillText('Ln', WORLD_W - 14 - lnW, 23);
    const x = WORLD_W - 14 - lnW - ctx.measureText('Ln').width - 10;
    // tools: AIR, then IDE with its bulb
    const airOn = v.air.activeSteps > 0 || (v.air.need > 0 && v.air.charge >= v.air.need);
    const ideOn = v.ide.bulbRowsLeft > 0 || v.gateRows.some((r) => r.bulbPlate !== null && r.plates.every((p) => p.state === 'idle'));
    const left = this.tool('AIR', x, airOn, false);
    this.tool('IDE', left - 8, ideOn, true);
  }

  /** One tool label of the top bar, right edge at `right`. Returns its left edge. */
  private tool(label: string, right: number, on: boolean, bulb: boolean): number {
    const ctx = this.ctx;
    ctx.font = `700 13px ${MONO}`;
    const w = ctx.measureText(label).width + 12 + (bulb ? 18 : 0);
    const x = right - w;
    roundRect(ctx, x + 0.5, 9.5, w - 1, 25, 6);
    ctx.lineWidth = 1;
    ctx.strokeStyle = on ? C.warn : C.line;
    ctx.stroke();
    ctx.fillStyle = on ? C.warn : C.dim;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (bulb) drawBulb(ctx, x + 5, 15, 14, on ? C.warn : C.dim);
    ctx.fillText(label, x + 6 + (bulb ? 18 : 0), 23);
    return x;
  }
}
