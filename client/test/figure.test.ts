// Kodee's pictures are drawn by their figure box, so a change of picture keeps
// his size and feet (review feedback from playing, 2026-12-06).
import { describe, expect, it } from 'vitest';
import { figureBox } from '../src/game/draw';

function alphaWith(n: number, filled: (x: number, y: number) => boolean): Uint8ClampedArray {
  const a = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (filled(x, y)) a[(y * n + x) * 4 + 3] = 255;
  return a;
}

describe('figureBox', () => {
  it('finds the box of the non-transparent pixels', () => {
    const a = alphaWith(16, (x, y) => x >= 3 && x <= 9 && y >= 2 && y <= 13);
    expect(figureBox(a, 16)).toEqual({ x0: 3, y0: 2, w: 7, h: 12 });
  });

  it('ignores nearly transparent pixels (soft edges)', () => {
    const a = alphaWith(8, (x, y) => x === 4 && y === 4);
    a[(0 * 8 + 0) * 4 + 3] = 10;
    expect(figureBox(a, 8)).toEqual({ x0: 4, y0: 4, w: 1, h: 1 });
  });

  it('an empty picture has no box', () => {
    expect(figureBox(new Uint8ClampedArray(4 * 4 * 4), 4)).toBeNull();
  });

  it('two pictures with the figure at different sizes draw the same height', () => {
    // The same figure, small in one square and large in the other.
    const small = figureBox(alphaWith(32, (x, y) => x >= 12 && x < 20 && y >= 14 && y < 24), 32)!;
    const large = figureBox(alphaWith(32, (x, y) => x >= 4 && x < 28 && y >= 2 && y < 32), 32)!;
    const drawnW = (b: { w: number; h: number }): number => (b.w * 50) / b.h;
    expect(drawnW(small)).toBeCloseTo(40);
    expect(drawnW(large)).toBeCloseTo(40);
  });
});
