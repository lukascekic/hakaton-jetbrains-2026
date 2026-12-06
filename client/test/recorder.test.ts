import { INPUT_MOVE, INPUT_POWER, MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS, MOVE_MAX } from '@hakaton/contract';
import { configFor, createRun, replay, restore, result, shapeOf, view, type Input, type Run, type View } from '@hakaton/sim';
import { describe, expect, it } from 'vitest';
import type { SimPort } from '../src/game/port';
import { AIR_BUFFER_STEPS, dragToWorld, Recorder, START_TARGET } from '../src/game/recorder';

const round = { seed: 1830492211, simVersion: 1 };
const shape = shapeOf({ pairs: [{ traps: [{}] }] });
const config = configFor(2);
/** World px for one MOVE unit. */
const UNIT_PX = 360 / 1024;

/** A thumb that jitters every step: never still, so the target changes all the time. */
function jitter(k: number): number {
  return (((k * 7919) % 23) - 11 + (k % 2 === 0 ? 0.6 : -0.4)) * UNIT_PX;
}

/**
 * A simulation that never ends, for the limits of the recorder itself. Air is
 * charged once chargedFrom steps have run, and a POWER 1 uses the charge up.
 */
function fakeSim(chargedFrom = Infinity): SimPort & { seen: Input[] } {
  const base = view(createRun(round, shape, config));
  const s = { step: 0, used: false };
  const seen: Input[] = [];
  const run = { __run: true } as Run;
  return {
    seen,
    createRun: () => run,
    restore: () => run,
    step: (_run, inputs) => {
      for (const input of inputs) {
        seen.push(input);
        if (input[1] === INPUT_POWER && input[2] === 1 && s.step >= chargedFrom) s.used = true;
      }
      s.step += 1;
    },
    view: (): View => ({
      ...base,
      step: s.step,
      air: { charge: s.step >= chargedFrom && !s.used ? 2 : 1, need: 2, activeSteps: s.used ? 300 : 0 },
    }),
    result: () => ({ height: 0, hash: '00000000', steps: s.step, alive: true, fellAtStep: null }),
  };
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
    rec.drag(0.1);
    rec.drag(-0.1);
    for (let k = 0; k < 120; k += 1) rec.tick();
    expect(rec.inputs).toEqual([]);
  });

  it('the target stays between 20 and 340 px, so no MOVE aims outside them', () => {
    const sim = fakeSim();
    const rec = new Recorder(sim.createRun(round, shape, config), { sim });
    const px = (value: number): number => (value * 90) / 256;
    rec.drag(-5000);
    expect(rec.targetPx).toBe(20);
    for (let k = 0; k < 12; k += 1) rec.tick();
    rec.drag(99999);
    expect(rec.targetPx).toBe(340);
    for (let k = 0; k < 12; k += 1) rec.tick();
    // The wall has no dead zone: the first px of thumb travel back moves the target.
    rec.drag(-1);
    expect(rec.targetPx).toBe(339);
    expect(rec.inputs.map((x) => x[2])).toEqual([57, 967]);
    for (const input of rec.inputs) {
      expect(px(input[2])).toBeGreaterThanOrEqual(20);
      expect(px(input[2])).toBeLessThanOrEqual(340);
    }
  });

  it('the thumb is amplified 1.5 times: about 213 px of travel on a 360 px screen crosses the world', () => {
    expect(dragToWorld(10, 360)).toBeCloseTo(15);
    expect(dragToWorld(213.4, 360)).toBeCloseTo(320.1);
    expect(dragToWorld(-39, 390)).toBeCloseTo(-54);
    expect(dragToWorld(10, 0)).toBe(0);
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
    for (let k = 0; rec.end === null && k < MAX_STEPS; k += 1) {
      rec.drag(k < 30 ? -14 : 0);
      rec.tick();
    }
    const r = result(rec.run);
    if (rec.end === 'fell') {
      expect(r.alive).toBe(false);
      expect(r.fellAtStep).toBe(rec.steps - 1);
    }
    expect(rec.end).not.toBeNull();
    expect(rec.tick()).toBe(false);
    expect(r).toEqual(replay(round, shape, shallow, rec.inputs, rec.steps, false));
  });

  it('a drag on every step writes a MOVE on every step, and the run ends at the limit, still sendable', () => {
    // Contract v4: MOVE_EVERY_STEPS is 1 and MAX_INPUTS equals MAX_STEPS, so steering has no lag.
    const sim = fakeSim();
    const rec = new Recorder(sim.createRun(round, shape, config), { sim });
    for (let k = 0; rec.end === null; k += 1) {
      rec.drag(Math.floor(k / MOVE_EVERY_STEPS) % 2 === 0 ? 3 : -3);
      rec.tick();
    }
    expect(['inputs', 'steps']).toContain(rec.end);
    expect(rec.inputs.length).toBeLessThanOrEqual(MAX_INPUTS);
    expect(rec.steps).toBeLessThanOrEqual(MAX_STEPS);
    expect(rec.inputs.length).toBeGreaterThan(MAX_INPUTS - 10);
    expect(rec.inputs.every((x, i) => i === 0 || x[0] - rec.inputs[i - 1]![0] >= MOVE_EVERY_STEPS)).toBe(true);
    expect(rec.tick()).toBe(false);
    expect(sim.seen).toEqual(rec.inputs);
  });

  it('reserveInputs ends the run that many inputs earlier', () => {
    const sim = fakeSim();
    const rec = new Recorder(sim.createRun(round, shape, config), { sim, reserveInputs: 1 });
    for (let k = 0; rec.end === null; k += 1) {
      rec.drag(Math.floor(k / MOVE_EVERY_STEPS) % 2 === 0 ? 3 : -3);
      rec.tick();
    }
    expect(rec.end).toBe('inputs');
    expect(rec.inputs.length).toBe(MAX_INPUTS - 1);
  });

  it('a run with few inputs stops at 36000 steps', () => {
    const sim = fakeSim();
    const rec = new Recorder(sim.createRun(round, shape, config), { sim });
    rec.drag(40);
    while (rec.end === null) rec.tick();
    expect(rec.end).toBe('steps');
    expect(rec.steps).toBe(MAX_STEPS);
    expect(rec.inputs.length).toBe(1);
  });

  it('resume goes on from the given inputs and steps, and the whole run replays the same', () => {
    const first = new Recorder(createRun(round, shape, config));
    for (let k = 0; k < 200; k += 1) {
      first.drag(jitter(k) * 2);
      first.tick();
    }
    expect(first.end).toBeNull();
    const inputs = first.inputs.slice();
    const run = restore(round, shape, config, inputs, 200);
    const rec = new Recorder(run, { resume: { inputs, steps: 200 } });
    expect(rec.steps).toBe(200);
    expect(rec.inputs).toEqual(inputs);
    // The thumb goes on from where the last MOVE left the target.
    expect(rec.target).toBe(inputs.at(-1)![2]);
    for (let k = 200; k < 400 && rec.end === null; k += 1) {
      rec.drag(jitter(k) * 2);
      rec.tick();
    }
    expect(rec.inputs.length).toBeGreaterThan(inputs.length);
    expect(rec.inputs.slice(0, inputs.length)).toEqual(inputs);
    expect(rec.inputs.every((x, i) => i === 0 || x[0] >= rec.inputs[i - 1]![0])).toBe(true);
    expect(rec.inputs.slice(inputs.length).every((x) => x[0] >= 200)).toBe(true);
    expect(result(rec.run)).toEqual(replay(round, shape, config, rec.inputs, rec.steps, false));
  });

  it('AIR pressed while charged writes POWER 1 in that step, once', () => {
    const sim = fakeSim(0);
    const rec = new Recorder(sim.createRun(round, shape, config), { sim });
    for (let k = 0; k < 5; k += 1) rec.tick();
    rec.pressAir();
    rec.pressAir();
    for (let k = 0; k < 30; k += 1) rec.tick();
    rec.pressAir(); // Air is running: nothing to write
    for (let k = 0; k < 30; k += 1) rec.tick();
    expect(rec.inputs).toEqual([[5, INPUT_POWER, 1]]);
  });

  it('AIR pressed up to 150 ms early is remembered, and POWER lands in the step Air charges', () => {
    expect(AIR_BUFFER_STEPS).toBe(9);
    const early = fakeSim(100);
    const rec = new Recorder(early.createRun(round, shape, config), { sim: early });
    for (let k = 0; k < 100 - AIR_BUFFER_STEPS; k += 1) rec.tick();
    rec.pressAir();
    for (let k = 0; k < 40; k += 1) rec.tick();
    expect(rec.inputs).toEqual([[100, INPUT_POWER, 1]]);

    const tooEarly = fakeSim(100);
    const rec2 = new Recorder(tooEarly.createRun(round, shape, config), { sim: tooEarly });
    for (let k = 0; k < 100 - AIR_BUFFER_STEPS - 1; k += 1) rec2.tick();
    rec2.pressAir();
    for (let k = 0; k < 40; k += 1) rec2.tick();
    expect(rec2.inputs).toEqual([]);
  });
});

describe('recorder after the first-15-s protection puts Kodee back', () => {
  it("takes Kodee's new place as the target, so the next drag goes on from there", () => {
    // A sim that, on step 10, returns Kodee to x = 300 px with a 'return' event.
    const base = view(createRun(round, shape, config));
    const s = { step: 0 };
    const seen: Input[] = [];
    const run = { __run: true } as Run;
    const port: SimPort = {
      createRun: () => run,
      restore: () => run,
      step: (_r, inputs) => { seen.push(...inputs); s.step += 1; },
      view: (): View => ({
        ...base,
        step: s.step,
        x: s.step >= 10 ? 300 * base.unit : base.x,
        events: s.step === 10 ? [{ kind: 'land' }, { kind: 'return' }] : [],
      }),
      result: () => ({ height: 0, hash: '00000000', steps: s.step, alive: true, fellAtStep: null }),
    };
    const rec = new Recorder(port.createRun(round, shape, config), { sim: port });
    rec.drag(-100); // the thumb aimed left, at 80 px
    for (let k = 0; k < 10; k += 1) rec.tick();
    expect(rec.targetPx).toBeCloseTo(300);
    const before = seen.length;
    rec.tick(); // no thumb movement: nothing to send, the sim already aims at 300 px
    expect(seen.length).toBe(before);
    rec.drag(10);
    rec.tick();
    expect(seen.at(-1)![1]).toBe(INPUT_MOVE);
    expect(seen.at(-1)![2]).toBe(Math.round((310 * 1024) / 360));
  });
});
