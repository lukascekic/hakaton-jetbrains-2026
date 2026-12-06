import type { Pack } from '@hakaton/contract';
import type { ViewGateRow, ViewPlate } from '@hakaton/sim';
import { describe, expect, it } from 'vitest';
import {
  airButtonBox, boxesOverlap, cameraFor, chipFor, drawNumbers, easeOut, enemyFor, fieldFor, plateBoxes, popupBox,
  popupStage, screenY, snippetFor, thumbZone, tokenize, touchTarget,
} from '../src/game/layout';

const UNIT = 256;
const px = (v: number): number => v * UNIT;

const pack: Pack = {
  formatVersion: 1, packId: 'test', title: 'Test', lang: 'en',
  pairs: [
    { id: 'null', enemy: { icon: 'ghost', label: 'null' }, right: { chip: '?.' }, traps: [{ chip: '!!', why: 'a' }, { chip: '==', why: 'b' }], fixed: 'user?.name', ask: 'q' },
    { id: 'done', enemy: { icon: 'robot', label: 'says done' }, right: { chip: 'Plan', icon: 'plan' }, traps: [{ icon: 'eye', why: 'c' }], fixed: 'review the diff', ask: 'q' },
  ],
};

function plates(count: 2 | 3, states: ViewPlate['state'][] = []): ViewPlate[] {
  const xs = count === 3 ? [8, 126, 244] : [8, 188];
  const w = count === 3 ? 108 : 164;
  return xs.map((x, i) => ({ x: px(x), w: px(w), choice: i, state: states[i] ?? 'idle' }));
}

function row(yPx: number, count: 2 | 3 = 2, states: ViewPlate['state'][] = []): ViewGateRow {
  return { id: 7, y: px(yPx), bandH: px(92), pairIndex: 0, plates: plates(count, states), bulbPlate: null, announced: true };
}

/** An iPhone SE in Safari: 375 x 550 CSS px is a view about 528 px tall. */
const small = fieldFor(375, 550);

describe('camera', () => {
  it('stretches the 360 px world to the screen width and keeps the best height 240 px above the bottom edge', () => {
    const cam = cameraFor(small, 1000);
    expect(cam.scale).toBeCloseTo(375 / 360);
    expect(cam.viewH).toBeCloseTo(528);
    expect(screenY(cam, 1000)).toBeCloseTo(528 - 240);
    expect(screenY(cam, 760)).toBeCloseTo(528);
    const tall = cameraFor(fieldFor(390, 844), 1000);
    // A taller phone sees more above; below the best height everyone sees the same 240 px.
    expect(tall.viewH - screenY(tall, 1000)).toBeCloseTo(240);
  });

  it('a wide screen gets a phone-shaped column in the middle', () => {
    const f = fieldFor(1280, 800);
    expect(f.width).toBe(545);
    expect(f.left).toBe(368);
    // Never shorter than 528 px of world.
    expect(cameraFor(f, 0).viewH).toBeGreaterThanOrEqual(528);
  });
});

describe('gate plates', () => {
  it('lie where the row puts them: two of 164 px or three of 108 px, 92 px tall', () => {
    const cam = cameraFor(small, 500);
    const two = plateBoxes(row(560), cam, UNIT);
    expect(two.map((b) => [b.x, b.w, b.h])).toEqual([[8, 164, 92], [188, 164, 92]]);
    // Band bottom 560 is 60 px above the best height: 300 px above the bottom edge.
    expect(two[0]!.y + two[0]!.h).toBeCloseTo(cam.viewH - 300);
    const three = plateBoxes(row(560, 3), cam, UNIT);
    expect(three.map((b) => b.x)).toEqual([8, 126, 244]);
    expect(three.every((b) => b.w === 108)).toBe(true);
  });

  it('are read above the thumb zone on the smallest screen: Kodee on the approach platform, 60 px under the band', () => {
    const cam = cameraFor(small, 500);
    const zone = thumbZone(cam.viewH);
    for (const box of plateBoxes(row(560, 3), cam, UNIT)) expect(boxesOverlap(box, zone)).toBe(false);
    expect(boxesOverlap(popupBox('full')!, zone)).toBe(false);
    expect(boxesOverlap(popupBox('small')!, zone)).toBe(false);
  });
});

describe('inspection popup, variant C', () => {
  const announce = { rowId: 7, pairIndex: 0, choices: [1, 0] };

  it('is full while the announced row is above the screen', () => {
    const cam = cameraFor(small, 100); // the top edge shows world px 388
    expect(popupStage({ announce, gateRows: [row(600)], unit: UNIT }, cam)).toBe('full');
    expect(popupStage({ announce, gateRows: [], unit: UNIT }, cam)).toBe('full');
    expect(popupBox('full')).toEqual({ x: 40, y: 54, w: 310, h: 92 });
  });

  it('shrinks to one line once the row is in the frame', () => {
    const cam = cameraFor(small, 400); // the top edge shows world px 688; the bar covers 44 px of it
    expect(popupStage({ announce, gateRows: [row(600)], unit: UNIT }, cam)).toBe('small');
    expect(popupBox('small')!.h).toBe(46);
    // Not yet: the band is still behind the top bar.
    expect(popupStage({ announce, gateRows: [row(600)], unit: UNIT }, cameraFor(small, 330))).toBe('full');
  });

  it('is gone after the row was passed, and when nothing is announced', () => {
    const cam = cameraFor(small, 700);
    expect(popupStage({ announce, gateRows: [row(600, 2, ['right', 'faded'])], unit: UNIT }, cam)).toBe('none');
    expect(popupStage({ announce: null, gateRows: [row(600)], unit: UNIT }, cam)).toBe('none');
    expect(popupBox('none')).toBeNull();
  });
});

describe('texts from the pack', () => {
  it('choice 0 is the right chip, 1 and 2 are the traps in pack order', () => {
    expect(chipFor(pack, 0, 0)).toEqual({ text: '?.', icon: null });
    expect(chipFor(pack, 0, 1)).toEqual({ text: '!!', icon: null });
    expect(chipFor(pack, 0, 2)).toEqual({ text: '==', icon: null });
  });

  it('a chip can carry a small picture, with or without a word', () => {
    expect(chipFor(pack, 1, 0)).toEqual({ text: 'Plan', icon: 'plan' });
    expect(chipFor(pack, 1, 1)).toEqual({ text: '', icon: 'eye' });
  });

  it('a pair index past the pack wraps, and missing data gives a placeholder instead of a crash', () => {
    expect(chipFor(pack, 2, 0)).toEqual({ text: '?.', icon: null });
    expect(chipFor(pack, 1, 2)).toEqual({ text: '?', icon: null });
    expect(chipFor(undefined, 0, 0)).toEqual({ text: '?', icon: null });
    expect(enemyFor(pack, 1)).toEqual({ icon: 'robot', label: 'says done', fixed: 'review the diff' });
    expect(enemyFor(undefined, 0).label).toBe('bug');
  });

  it('the gain of a launch is 36 lines with the design numbers', () => {
    expect(drawNumbers(undefined)).toEqual({ enemyAbovePx: 150, gainLines: 36, minCenterPx: 20, maxCenterPx: 340 });
    expect(drawNumbers({ gatesLaunchSpeed: 900, kodeeGravity: 1800, gatesEnemyAbovePx: 120 }).gainLines).toBe(18);
  });
});

describe('touch', () => {
  it('the lower half steers, the AIR button is AIR, the upper half is nothing', () => {
    const viewH = 528;
    const air = airButtonBox(viewH);
    expect(air.w).toBeGreaterThanOrEqual(56);
    expect(air.h).toBeGreaterThanOrEqual(56);
    expect(touchTarget(air.x + 30, air.y + 30, viewH)).toBe('air');
    expect(touchTarget(100, viewH - 100, viewH)).toBe('steer');
    expect(touchTarget(100, viewH / 2 - 1, viewH)).toBe('none');
    expect(touchTarget(350, 20, viewH)).toBe('none');
  });
});

describe('platform code', () => {
  it('fits the platform: at most 8 characters on 52 to 72 px, more on the wide ones', () => {
    for (let w = 52; w <= 72; w += 1) {
      for (let seed = 0; seed < 12; seed += 1) {
        const text = snippetFor('plain', w, seed);
        expect(text.length).toBeGreaterThan(0);
        expect(text.length).toBeLessThanOrEqual(8);
        expect(text.length * 7.8 + 8).toBeLessThanOrEqual(w + 0.5);
      }
    }
    expect(snippetFor('approach', 96, 3)).toBe('fun go() {');
    expect(snippetFor('plain', 360, 0)).toBe('fun main() = kodee.jump()');
    expect(snippetFor('continue', 200, 0)).toBe('// revived: keep going');
  });

  it('is coloured as Kotlin', () => {
    expect(tokenize('val n=42')).toEqual([{ text: 'val', kind: 'kw' }, { text: ' n=', kind: 'code' }, { text: '42', kind: 'num' }]);
    expect(tokenize('print(x)')[0]).toEqual({ text: 'print', kind: 'fn' });
    expect(tokenize('// todo')).toEqual([{ text: '// todo', kind: 'cmt' }]);
    expect(tokenize('"kodee"')).toEqual([{ text: '"kodee"', kind: 'str' }]);
  });
});

describe('easing', () => {
  it('slows down at the end', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.8);
    expect(easeOut(2)).toBe(1);
  });
});
