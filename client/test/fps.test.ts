import { describe, expect, it } from 'vitest';
import { FrameMeter } from '../src/game/fps';

describe('frame meter of ?fps', () => {
  it('gives the share of frames up to 20 ms', () => {
    const m = new FrameMeter();
    let now = 0;
    for (let i = 0; i < 100; i += 1) {
      const dt = i % 10 === 0 ? 34 : 16.7;
      now += dt;
      m.add(now, dt);
    }
    expect(m.share(now)).toEqual({ share: 0.9, frames: 100 });
    expect(new FrameMeter().share(0)).toEqual({ share: 1, frames: 0 });
  });

  it('counts only the last 60 s', () => {
    const m = new FrameMeter();
    let now = 0;
    for (let i = 0; i < 600; i += 1) { now += 50; m.add(now, 50); } // 30 s of slow frames
    for (let i = 0; i < 7200; i += 1) { now += 10; m.add(now, 10); } // 72 s of fast ones
    const r = m.share(now);
    expect(r.share).toBe(1);
    expect(r.frames).toBeGreaterThan(5990);
    expect(r.frames).toBeLessThanOrEqual(6001);
  });
});
