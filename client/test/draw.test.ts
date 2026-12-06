import { describe, expect, it } from 'vitest';
import { noLigatures } from '../src/game/draw';
import { knownIcon } from '../src/game/icons';

describe('drawing helpers', () => {
  it('chips keep "?." and "!!" as typed: a non-joiner between characters, nothing else', () => {
    expect(noLigatures('?.')).toBe('?‌.');
    expect(noLigatures('!!').replace(/‌/g, '')).toBe('!!');
    expect(noLigatures('')).toBe('');
  });

  it('knows the nine problem pictures and the six chip pictures', () => {
    for (const name of ['ghost', 'bomb', 'clone', 'lock', 'maze', 'mask', 'leak', 'robot', 'clock', 'eye', 'split', 'plan', 'test', 'branch', 'two']) {
      expect(knownIcon(name)).toBe(true);
    }
    expect(knownIcon('nope')).toBe(false);
    expect(knownIcon(null)).toBe(false);
  });
});
