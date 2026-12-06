// The golden recorded run must replay to the same hashes for as long as
// SIM_VERSION stays the same. A behaviour change without a new SIM_VERSION
// fails here.
//
// Writing golden.json: `WRITE_GOLDEN=1 npm test -w sim`. It refuses to replace
// a file of the same SIM_VERSION whose hashes differ: raise SIM_VERSION first.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configFor, restore, result, shapeOf, SIM_VERSION, step, view, type Input } from '../src/index';
import { botRun } from './bot';
import { measure, type Golden } from './golden';

const file = new URL('./golden.json', import.meta.url);
const GOLDEN_STEPS = 6000;

function record(): Golden {
  const round = { seed: 1830492211, simVersion: SIM_VERSION };
  const shape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }] });
  const config = { ...configFor(2) };
  // A right-picking player that uses Air: gates, the swarm and Air stairs are all in the run.
  const bot = botRun(round, shape, config, GOLDEN_STEPS, { air: true });
  // Like the recorder on the phone: a MOVE only when the target changes.
  let sent = 512;
  const inputs = bot.inputs.filter((x) => {
    if (x[1] !== 1) return true;
    if (x[2] === sent) return false;
    sent = x[2];
    return true;
  });
  const steps = bot.steps;
  const m = measure(round, shape, config, inputs, steps);
  const full = measure(round, shape, config, bot.inputs, steps);
  if (full.result.hash !== m.result.hash) throw new Error('dropping repeated MOVEs changed the run');
  if (m.landing === null) throw new Error('the golden run never lands on a platform');
  if (!inputs.some((x) => x[1] === 2)) throw new Error('the golden run never uses Air');
  return { simVersion: SIM_VERSION, round, shape, config, steps, inputs, checkpoints: m.checkpoints, landing: m.landing, result: m.result };
}

function read(): Golden | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Golden) : null;
}

describe('golden recorded run', () => {
  if (process.env.WRITE_GOLDEN) {
    it('writes golden.json', () => {
      const old = read();
      const fresh = record();
      if (old && old.simVersion === SIM_VERSION) {
        const again = measure(old.round, old.shape, old.config, old.inputs, old.steps);
        expect(again.checkpoints, 'hashes changed with the same SIM_VERSION: raise SIM_VERSION first').toEqual(old.checkpoints);
      }
      const lines = JSON.stringify(fresh, null, 1)
        .replace(/\[\s+(-?\d+),\s+(-?\d+),\s+(-?\d+)\s+\]/g, '[$1,$2,$3]')
        .replace(/\{\s+"step": (\d+),\s+"hash": "([0-9a-f]+)"\s+\}/g, '{ "step": $1, "hash": "$2" }');
      writeFileSync(file, `${lines}\n`);
    });
    return;
  }

  const golden = read();

  it('exists and is from this SIM_VERSION', () => {
    expect(golden, 'sim/test/golden.json is missing: WRITE_GOLDEN=1 npm test -w sim').not.toBeNull();
    expect(golden!.simVersion, 'SIM_VERSION changed: rewrite golden.json with WRITE_GOLDEN=1 npm test -w sim').toBe(SIM_VERSION);
  });

  it('covers 600-step checkpoints, the end, and one landing', () => {
    expect(golden!.steps).toBeGreaterThanOrEqual(3000);
    expect(golden!.checkpoints.length).toBe(Math.ceil(golden!.steps / 600));
    expect(golden!.checkpoints.at(-1)!.step).toBe(golden!.steps);
    expect(golden!.landing.before).not.toBe(golden!.landing.after);
  });

  it('replays to the same hashes', () => {
    const g = golden!;
    const m = measure(g.round, g.shape, g.config, g.inputs, g.steps);
    const why = `hash changed while SIM_VERSION stayed ${SIM_VERSION}: raise SIM_VERSION in sim/src/index.ts, then rewrite golden.json`;
    expect(m.landing, why).toEqual(g.landing);
    expect(m.checkpoints, why).toEqual(g.checkpoints);
    expect(m.result, why).toEqual(g.result);
  });

  it('has gate rows and Air, and restore in the middle gives the same end', () => {
    const g = golden!;
    expect(g.inputs.some((x) => x[1] === 2)).toBe(true);
    const mid = g.steps >> 1;
    const run = restore(g.round, g.shape, g.config, g.inputs, mid);
    let i = g.inputs.findIndex((x) => x[0] >= mid);
    if (i < 0) i = g.inputs.length;
    for (let k = mid; k < g.steps; k += 1) {
      const now: Input[] = [];
      while (i < g.inputs.length && g.inputs[i]![0] === k) now.push(g.inputs[i++]!);
      step(run, now);
    }
    expect(result(run)).toEqual(g.result);
    expect(view(run).gateLog.length).toBeGreaterThan(4);
  });
});
