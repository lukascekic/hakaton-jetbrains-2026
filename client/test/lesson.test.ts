// Which pair the end-of-round screen shows (order 05-3): the one that hurt the
// most, from the sim's gate log and the pack's texts.
import type { Pack } from '@hakaton/contract';
import type { GateLogEntry } from '@hakaton/sim';
import { describe, expect, it } from 'vitest';
import { pickLesson } from '../src/ui/lesson';

const pack: Pack = {
  formatVersion: 1, packId: 'kotlin', title: 'Kotlin', lang: 'en',
  pairs: [
    { id: 'null-safe-call', enemy: { icon: 'ghost', label: 'null' }, right: { chip: '?.' }, traps: [{ chip: '!!', why: 'Throws NullPointerException when the value is null.' }, { chip: '==', why: 'Compares, does not call.' }], fixed: 'user?.name', ask: 'When is !! actually fine?' },
    { id: 'elvis', enemy: { icon: 'bomb', label: 'crash' }, right: { chip: '?:' }, traps: [{ chip: 'as', why: 'A cast does not give a default.' }], fixed: 'name ?: "guest"', ask: 'What goes on the right of ?: ?' },
    { id: 'review', enemy: { icon: 'robot', label: 'says done' }, right: { icon: 'eye', chip: 'Review' }, traps: [{ icon: 'two', why: 'Two agents agree on the same mistake.' }], fixed: 'review the diff', ask: 'What do you check first?' },
  ],
};

let row = 0;
const gate = (pairIndex: number, choice: number, announceStep: number, triggerStep: number): GateLogEntry => ({
  rowId: (row += 1), pairIndex, plates: 2, bulb: false, choice, right: choice === 0, announceStep, triggerStep,
});

describe('the pair on the end-of-round screen', () => {
  it('no gates passed: nothing to show', () => {
    expect(pickLesson([], pack)).toBeNull();
  });

  it('the pair missed most often, with the trap that was picked, its why, the right chip and the fixed line', () => {
    const log = [gate(1, 1, 0, 100), gate(0, 1, 200, 300), gate(2, 0, 400, 500), gate(0, 2, 600, 700), gate(0, 0, 800, 900)];
    expect(pickLesson(log, pack)).toEqual({
      pairIndex: 0,
      enemy: { icon: 'ghost', label: 'null' },
      picked: { chip: '==', why: 'Compares, does not call.' },
      right: '?.',
      fixed: 'user?.name',
      ask: 'When is !! actually fine?',
      misses: 3,
    });
  });

  it('pairs missed equally often: the one missed last', () => {
    const log = [gate(0, 1, 0, 100), gate(1, 1, 200, 300)];
    const lesson = pickLesson(log, pack)!;
    expect(lesson.pairIndex).toBe(1);
    expect(lesson.picked).toEqual({ chip: 'as', why: 'A cast does not give a default.' });
    expect(lesson.misses).toBe(2);
  });

  it('within the pair, the trap picked most often', () => {
    const log = [gate(0, 1, 0, 100), gate(0, 1, 200, 300), gate(0, 2, 400, 500)];
    expect(pickLesson(log, pack)!.picked!.chip).toBe('!!');
  });

  it('no wrong gate: the pair with the least time between the announcement and the gate, without a picked trap', () => {
    const log = [gate(0, 0, 0, 240), gate(1, 0, 300, 420), gate(2, 0, 500, 700)];
    const lesson = pickLesson(log, pack)!;
    expect(lesson.pairIndex).toBe(1);
    expect(lesson.picked).toBeNull();
    expect(lesson.right).toBe('?:');
    expect(lesson.fixed).toBe('name ?: "guest"');
    expect(lesson.misses).toBe(0);
  });

  it('a chip without a word is named by its icon', () => {
    const lesson = pickLesson([gate(2, 1, 0, 100)], pack)!;
    expect(lesson.picked).toEqual({ chip: 'two', why: 'Two agents agree on the same mistake.' });
    expect(lesson.right).toBe('Review');
  });

  it('rows the pack does not know are skipped', () => {
    expect(pickLesson([gate(7, 1, 0, 100)], pack)).toBeNull();
    expect(pickLesson([gate(1, 2, 0, 100)], pack)).toBeNull(); // pair 1 has one trap
    expect(pickLesson([gate(7, 1, 0, 100), gate(1, 0, 0, 50)], pack)!.pairIndex).toBe(1);
  });
});
