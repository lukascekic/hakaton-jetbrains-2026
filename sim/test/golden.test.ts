// The golden recorded run must replay to the same hashes for as long as
// SIM_VERSION stays the same. A behaviour change without a new SIM_VERSION
// fails here.
//
// Writing golden.json: `WRITE_GOLDEN=1 npm test -w sim`. It refuses to replace
// a file of the same SIM_VERSION whose hashes differ: raise SIM_VERSION first.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configFor, shapeOf, SIM_VERSION } from '../src/index';
import { botRun } from './bot';
import { measure, type Golden } from './golden';

const file = new URL('./golden.json', import.meta.url);
const GOLDEN_STEPS = 6000;

function record(): Golden {
  const round = { seed: 1830492211, simVersion: SIM_VERSION };
  const shape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }] });
  const config = { ...configFor(2) };
  const bot = botRun(round, shape, config, GOLDEN_STEPS);
  // Like the recorder on the phone: a MOVE only when the target changes.
  const inputs = bot.inputs.filter((x, i, all) => x[2] !== (i === 0 ? 512 : all[i - 1]![2]));
  const steps = bot.steps;
  const m = measure(round, shape, config, inputs, steps);
  const full = measure(round, shape, config, bot.inputs, steps);
  if (full.result.hash !== m.result.hash) throw new Error('dropping repeated MOVEs changed the run');
  if (m.landing === null) throw new Error('the golden run never lands on a platform');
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
});
