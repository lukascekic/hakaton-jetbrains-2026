import { describe, expect, it } from 'vitest';
import { FixedStep, MAX_FRAME_MS, STEP_MS } from '../src/game/loop';

describe('fixed step loop', () => {
  it('runs 60 steps for one second of 60 Hz frames', () => {
    const loop = new FixedStep();
    let n = 0;
    for (let f = 0; f < 60; f += 1) n += loop.advance(1000 / 60);
    expect(n).toBe(60);
  });

  it('runs 60 steps for one second of 120 Hz frames, and of uneven frames', () => {
    const fast = new FixedStep();
    let n = 0;
    for (let f = 0; f < 120; f += 1) n += fast.advance(1000 / 120);
    expect(n).toBe(60);
    const uneven = new FixedStep();
    let m = 0;
    for (let f = 0; f < 50; f += 1) m += uneven.advance(f % 2 === 0 ? 7 : 33);
    expect(m).toBe(60);
  });

  it('a long frame counts as at most 100 ms, so a hidden tab pauses the game', () => {
    expect(MAX_FRAME_MS).toBe(100);
    const loop = new FixedStep();
    expect(STEP_MS).toBeCloseTo(1000 / 60);
    expect(loop.advance(30_000)).toBe(6);
    expect(loop.advance(-5)).toBe(0);
  });
});
