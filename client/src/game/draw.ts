// Canvas 2D drawing of the bare jumper (order 04-1): platforms and Kodee are
// rectangles, the camera follows the best height, the 360 px world is scaled
// to the width of the play field. Reads only view(run).
import type { View } from '@hakaton/sim';

const PLATFORM_H = 8;
const KODEE_H = 26;
/** The best height sits this far from the top of the field. */
const BEST_FROM_TOP = 0.38;
/** At the start the ground sits this far from the bottom. */
const GROUND_FROM_BOTTOM = 0.12;

const BG = '#1e1f22';
const PLATFORM = '#6f737a';
const GROUND = '#43454a';
const KODEE = '#7f52ff';
const EYE = '#ffffff';
const TEXT = '#dfe1e5';
const MARK = 'rgba(127, 82, 255, 0.55)';

/** Where the 360 px world lies on the canvas, in CSS px. */
export interface Field { left: number; width: number; height: number }

/** The play field: the full width on a phone; a phone-shaped column on a wide screen. */
export function fieldFor(cssW: number, cssH: number): Field {
  const width = Math.min(cssW, Math.round(cssH * 0.62));
  return { left: Math.round((cssW - width) / 2), width, height: cssH };
}

export function drawFrame(ctx: CanvasRenderingContext2D, v: View, field: Field, dpr: number, targetX: number | null): void {
  const worldW = v.worldW / v.unit;
  const scale = (field.width / worldW) * dpr;
  const viewH = field.height / (field.width / worldW);
  const best = v.bestY / v.unit;
  const top = Math.max(best + viewH * BEST_FROM_TOP, viewH * (1 - GROUND_FROM_BOTTOM));
  const sy = (y: number): number => top - y / v.unit;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#141517';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, field.left * dpr, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, worldW, viewH);

  for (const p of v.platforms) {
    const y = sy(p.y);
    if (y < -PLATFORM_H || y > viewH + PLATFORM_H) continue;
    ctx.fillStyle = p.w >= v.worldW ? GROUND : PLATFORM;
    ctx.fillRect(p.x / v.unit, y, p.w / v.unit, PLATFORM_H);
  }

  if (targetX !== null) {
    ctx.fillStyle = MARK;
    ctx.fillRect(targetX / v.unit - 1, viewH - 14, 2, 14);
  }

  const half = v.playerHalfW / v.unit;
  const kx = v.x / v.unit - half;
  const ky = sy(v.y) - KODEE_H;
  ctx.fillStyle = KODEE;
  ctx.fillRect(kx, ky, half * 2, KODEE_H);
  ctx.fillStyle = EYE;
  ctx.fillRect(kx + half * 0.45, ky + 7, 4, 6);
  ctx.fillRect(kx + half * 1.25, ky + 7, 4, 6);

  ctx.fillStyle = TEXT;
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(String(v.height), 12, 12);
}
