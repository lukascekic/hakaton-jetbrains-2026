// Problem pictures (enemy.icon) and chip pictures (icon next to a chip), drawn
// with one line in a 32x32 box, as in design/proba.html. The chip pictures
// (eye, split, plan, test, branch, two) are not in the design files; they are
// drawn here, as dizajn section 3 asks of task 05.

const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const rect = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;

/** Stroked outline and filled dots of each picture. */
const SHAPES: Record<string, { stroke: string; fill?: string }> = {
  ghost: { stroke: 'M6 28V14a10 10 0 0 1 20 0v14l-4-4-3 4-3-4-3 4-3-4z', fill: circle(12, 14, 1.6) + circle(20, 14, 1.6) },
  bomb: { stroke: circle(14, 19, 9) + 'M20 12l5-5M25 3v3M29 7h-3M28 4l-2 2' },
  clone: { stroke: rect(4, 11, 16, 16, 2) + rect(12, 4, 16, 16, 2) },
  lock: { stroke: rect(7, 14, 18, 13, 2) + 'M11 14v-4a5 5 0 0 1 10 0v4' },
  maze: { stroke: 'M4 4h24v24H4V10h18v12H10v-6h6' },
  mask: { stroke: 'M4 8q12-5 24 0 0 14-12 20Q4 22 4 8zM9 14h5M18 14h5' },
  leak: { stroke: 'M16 4s-9 11-9 16a9 9 0 0 0 18 0c0-5-9-16-9-16z' },
  robot: { stroke: rect(6, 10, 20, 16, 3) + 'M16 10V5M11 16v3M21 16v3M12 23h8' + circle(16, 4, 1.5) },
  clock: { stroke: circle(16, 16, 12) + 'M16 9v7l5 3' },
  // chip pictures
  eye: { stroke: 'M3 16q13-14 26 0q-13 14-26 0z' + circle(16, 16, 4) },
  split: { stroke: 'M16 28V16M16 16L7 6M16 16l9-10M4 9V5h4M28 9V5h-4' },
  plan: { stroke: rect(6, 5, 20, 23, 2) + 'M11 12h10M11 17h10M11 22h6' },
  test: { stroke: 'M5 17l7 7L27 8' },
  branch: { stroke: circle(9, 7, 3) + circle(9, 25, 3) + circle(23, 11, 3) + 'M9 10v12M23 14q0 6-12 9' },
  two: { stroke: rect(3, 9, 12, 14, 2) + rect(17, 9, 12, 14, 2) },
};

const cache = new Map<string, { stroke: Path2D; fill: Path2D | null } | null>();

function pathsOf(name: string): { stroke: Path2D; fill: Path2D | null } | null {
  let p = cache.get(name);
  if (p === undefined) {
    const s = SHAPES[name];
    p = s === undefined || typeof Path2D !== 'function' ? null : { stroke: new Path2D(s.stroke), fill: s.fill ? new Path2D(s.fill) : null };
    cache.set(name, p);
  }
  return p;
}

export function knownIcon(name: string | null | undefined): boolean {
  return typeof name === 'string' && SHAPES[name] !== undefined;
}

/** Draws a picture with its top-left corner at (x, y), size px square. An unknown name draws a "?" in a circle. */
export function drawIcon(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, color: string): void {
  const p = pathsOf(knownIcon(name) ? name : 'bomb');
  if (p === null) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(p.stroke);
  if (p.fill !== null) ctx.fill(p.fill);
  ctx.restore();
}

/** The IDE bulb, 16x16 box. */
export function drawBulb(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 16, size / 16);
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = 'rgba(242,197,92,0.25)';
  ctx.beginPath();
  ctx.moveTo(8, 1.6);
  ctx.arc(8, 6.2, 4.6, -Math.PI / 2, Math.PI * 0.85, true);
  ctx.lineTo(5.3, 11.5);
  ctx.lineTo(10.7, 11.5);
  ctx.lineTo(10.7, 9.9);
  ctx.arc(8, 6.2, 4.6, Math.PI * 0.15, -Math.PI / 2, true);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(6, 14);
  ctx.lineTo(10, 14);
  ctx.stroke();
  ctx.restore();
}

/** The squiggle an IDE draws under an error. */
export function drawSquiggle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x, y + 4);
  for (let i = 0; x + i * 5.5 < x + w; i += 1) {
    ctx.quadraticCurveTo(x + i * 5.5 + 2.75, y + (i % 2 === 0 ? -1 : 9), x + (i + 1) * 5.5, y + 4);
  }
  ctx.stroke();
  ctx.restore();
}
