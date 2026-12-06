// The dotted "AIR" on the AIR button (Luka, 2026-12-06: the dotted lettering of Air).
import { describe, expect, it } from 'vitest';
import { dotMatrix } from '../src/game/draw';

describe('dotMatrix', () => {
  it('AIR is three 5x7 letters with one empty column between them', () => {
    const m = dotMatrix('AIR');
    expect(m.cols).toBe(17);
    expect(m.on.every(([c, r]) => c >= 0 && c < 17 && r >= 0 && r < 7)).toBe(true);
    // The gaps between letters stay dark.
    expect(m.on.some(([c]) => c === 5 || c === 11)).toBe(false);
  });

  it('draws the letters as written', () => {
    const lit = new Set(dotMatrix('A').on.map(([c, r]) => `${c},${r}`));
    // The bar of the A and its two legs.
    for (let c = 0; c < 5; c += 1) expect(lit.has(`${c},3`)).toBe(true);
    expect(lit.has('0,6') && lit.has('4,6')).toBe(true);
    expect(lit.has('2,6')).toBe(false);
  });

  it('skips letters it does not know', () => {
    expect(dotMatrix('A?').on).toEqual(dotMatrix('A').on);
  });
});

describe('protectedLabel', () => {
  it('counts whole seconds down and never shows 0 while the protection lasts', async () => {
    const { protectedLabel } = await import('../src/game/draw');
    expect(protectedLabel(900)).toBe('// protected 15 s');
    expect(protectedLabel(61)).toBe('// protected 2 s');
    expect(protectedLabel(1)).toBe('// protected 1 s');
  });
});
