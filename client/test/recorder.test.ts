import { INPUT_MOVE, MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS, MOVE_MAX } from '@hakaton/contract';
import { configFor, createRun, replay, result, shapeOf, view } from '@hakaton/sim';
import { describe, expect, it } from 'vitest';
import { dragToMove, Recorder, START_TARGET } from '../src/game/recorder';

const round = { seed: 1830492211, simVersion: 1 };
const shape = shapeOf({ pairs: [{ traps: [{}] }] });
const config = configFor(2);

/** A thumb that jitters every step: never still, so the target changes all the time. */
function jitter(k: number): number {
  return ((k * 7919) % 23) - 11 + (k % 2 === 0 ? 0.6 : -0.4);
}

/**
 * A thumb that steers toward the next platform. With wiggle it also keeps the
 * target moving by one unit, so a MOVE is due every 6 steps.
 */
function steer(rec: Recorder, k: number, lastLand: { y: number }, wiggle: boolean): number {
  const v = view(rec.run);
  if (v.platforms.some((p) => p.y === v.y)) lastLand.y = v.y;
  const next = v.platforms.find((p) => p.y > lastLand.y) ?? v.platforms[v.platforms.length - 1]!;
  const centre = Math.round((next.x + (next.w >> 1)) / 90);
  const side = wiggle ? (Math.floor(k / MOVE_EVERY_STEPS) % 2 === 0 ? 1 : -1) : 0;
  let want = Math.max(1, Math.min(MOVE_MAX - 1, centre)) + side;
  const sent = rec.inputs.length > 0 ? rec.inputs[rec.inputs.length - 1]![2] : START_TARGET;
  if (want === sent) want += 2 * side;
  return want - rec.target;
}

describe('recorder', () => {
  it('dense thumb moves on every step give at most one MOVE per 6 steps, only on change', () => {
    const rec = new Recorder(createRun(round, shape, config));
    for (let k = 0; k < 3000 && rec.end === null; k += 1) {
      rec.drag(jitter(k));
      rec.tick();
    }
    expect(rec.inputs.length).toBeGreaterThan(10);
    let last = START_TARGET;
    for (let i = 0; i < rec.inputs.length; i += 1) {
      const [s, kind, value] = rec.inputs[i]!;
      expect(kind).toBe(INPUT_MOVE);
      expect(Number.isInteger(value) && value >= 0 && value <= MOVE_MAX).toBe(true);
      expect(value).not.toBe(last);
      if (i > 0) expect(s - rec.inputs[i - 1]![0]).toBeGreaterThanOrEqual(MOVE_EVERY_STEPS);
      last = value;
    }
  });

  it('a still thumb writes nothing', () => {
    const rec = new Recorder(createRun(round, shape, config));
    rec.drag(0.3);
    rec.drag(-0.3);
    for (let k = 0; k < 120; k += 1) rec.tick();
    expect(rec.inputs).toEqual([]);
  });

  it('the target stays between the walls, 0 to 1023', () => {
    const rec = new Recorder(createRun(round, shape, config));
    rec.drag(-5000);
    expect(rec.target).toBe(0);
    rec.drag(1023.4);
    expect(rec.target).toBe(MOVE_MAX);
    rec.drag(99999);
    expect(rec.target).toBe(MOVE_MAX);
  });

  it('one screen width of thumb drag crosses the 360 px world', () => {
    expect(dragToMove(390, 390)).toBeCloseTo(1024);
    expect(dragToMove(-39, 390)).toBeCloseTo(-102.4);
  });

  it('playing step by step with the recorder and replaying its inputs give the same result', () => {
    const rec = new Recorder(createRun(round, shape, config));
    for (let k = 0; rec.end === null; k += 1) {
      rec.drag(jitter(k) * 3);
      rec.tick();
    }
    expect(rec.steps).toBeGreaterThan(0);
    expect(rec.inputs.every((x) => x[0] >= 0 && x[0] < rec.steps)).toBe(true);
    expect(result(rec.run)).toEqual(replay(round, shape, config, rec.inputs, rec.steps, false));
  });

  it('a fall ends the run on that step, and the replay ends the same', () => {
    const shallow = { ...config, deathDepth: 2560 };
    const rec = new Recorder(createRun(round, shape, shallow));
    for (let k = 0; rec.end === null; k += 1) {
      rec.drag(k < 30 ? -40 : 0);
      rec.tick();
    }
    expect(rec.end).toBe('fell');
    const r = result(rec.run);
    expect(r.alive).toBe(false);
    expect(r.fellAtStep).toBe(rec.steps - 1);
    expect(rec.tick()).toBe(false);
    expect(r).toEqual(replay(round, shape, shallow, rec.inputs, rec.steps, false));
  });

  it('the run stops at 6000 inputs, before 36000 steps, alive, and replays the same', () => {
    const rec = new Recorder(createRun(round, shape, config));
    const lastLand = { y: 0 };
    for (let k = 0; rec.end === null; k += 1) {
      rec.drag(steer(rec, k, lastLand, true));
      rec.tick();
    }
    expect(rec.end).toBe('inputs');
    expect(rec.inputs.length).toBe(MAX_INPUTS);
    expect(rec.steps).toBeLessThan(MAX_STEPS);
    expect(rec.inputs.at(-1)![0]).toBe(rec.steps - 1);
    expect(rec.tick()).toBe(false);
    const r = result(rec.run);
    expect(r.alive).toBe(true);
    expect(r).toEqual(replay(round, shape, config, rec.inputs, rec.steps, false));
  });

  it('a run with few inputs stops at 36000 steps', () => {
    const rec = new Recorder(createRun(round, shape, config));
    const lastLand = { y: 0 };
    for (let k = 0; rec.end === null; k += 1) {
      // No wiggle: the target changes only when the next platform does.
      rec.drag(steer(rec, k, lastLand, false));
      rec.tick();
    }
    expect(rec.end).toBe('steps');
    expect(rec.steps).toBe(MAX_STEPS);
    expect(rec.inputs.length).toBeLessThan(MAX_INPUTS);
    expect(result(rec.run)).toEqual(replay(round, shape, config, rec.inputs, rec.steps, false));
  });
});
