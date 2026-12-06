// sim/tools/report.ts over a small made-up export (ugovor, section 12).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFor, restore, shapeOf, SIM_VERSION, view, type GateLogEntry, type Input } from '../src/index';
import { botRun } from './bot';

const shape = shapeOf({ pairs: [{ traps: [{}] }, { traps: [{}, {}] }, { traps: [{}, {}] }] });
const sim = { ...configFor(2) };
const config = { difficulty: 2, reviveEnabled: true, bankRequired: false, bankSymbols: 10, sim };

describe('report', () => {
  it('replays the runs of an export and counts rows, reading time and round length', () => {
    const lines: unknown[] = [];
    let id = 0;
    const event = (ts: number, type: string, body: unknown, outcome: unknown = null): void => {
      id += 1;
      lines.push({ id, ts, type, key: null, epoch: 1, body, outcome });
    };
    event(1000, 'server_started', { simVersion: SIM_VERSION, verifyMode: 'replay' });
    event(1001, 'config_issued', { configHash: 'c0ffee00', config });
    event(1002, 'pack_seen', { packId: 'kotlin', packHash: 'packpack', shape });

    const logs: GateLogEntry[] = [];
    const team: number[] = [];
    const others: number[] = [];
    const runs: { player: string; nick: string; seed: number; pick: 'right' | 'random'; cont?: boolean; permit?: boolean }[] = [
      { player: 'p-ana', nick: 'Ana', seed: 11, pick: 'right' },
      { player: 'p-ana', nick: 'Ana', seed: 12, pick: 'random', cont: true, permit: true },
      { player: 'p-ana', nick: 'Ana', seed: 17, pick: 'random' },
      { player: 'p-ana', nick: 'Ana', seed: 18, pick: 'right' },
      { player: 'p-x', nick: 'Kodee-1', seed: 13, pick: 'random' },
      { player: 'p-x', nick: 'Kodee-1', seed: 14, pick: 'random', cont: true, permit: false },
      { player: 'p-x', nick: 'Kodee-1', seed: 15, pick: 'right' },
      { player: 'p-x', nick: 'Kodee-1', seed: 16, pick: 'random' },
    ];
    runs.forEach((r, n) => {
      const round = { epoch: 1, hour: 1, variant: 0, seed: r.seed, simVersion: SIM_VERSION, packId: 'kotlin', packHash: 'packpack', configHash: 'c0ffee00', sig: 'x' };
      const b = botRun(round, shape, sim, 36000, { pick: r.pick, seed: r.seed });
      let inputs: Input[] = b.inputs;
      let steps = b.steps;
      let log = b.log;
      if (r.cont) {
        const k = b.result.fellAtStep!;
        inputs = [...b.inputs, [k, 3, 0]];
        steps = k + 301;
        if (r.permit) log = view(restore(round, shape, sim, inputs, steps)).gateLog.slice();
      }
      logs.push(...log);
      // Every round of a team player counts for length; of anyone else, the first three.
      if (r.nick === 'Ana') team.push(steps / 60);
      else if (others.length < 3) others.push(steps / 60);
      event(2000 + n, 'run_accepted', { runId: `r${n}`, playerId: r.player, nick: r.nick, round, steps, inputs, claim: { height: 0, hash: '00000000' } },
        { status: 200, body: { runId: `r${n}`, status: 'accepted', height: 0, verify: 'replay', mismatch: false, permitUsed: r.permit === true, epoch: 1, hour: 1, onTable: true, why: null } });
    });
    // A run of another sim version is skipped.
    event(3000, 'run_accepted', { runId: 'old', playerId: 'p-y', nick: 'Old', round: { seed: 1, simVersion: SIM_VERSION - 1, configHash: 'c0ffee00', packHash: 'packpack' }, steps: 10, inputs: [], claim: {} },
      { status: 200, body: { permitUsed: false } });

    const dir = mkdtempSync(join(tmpdir(), 'report-'));
    const file = join(dir, 'export.ndjson');
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const out = execFileSync(process.execPath, ['sim/tools/report.ts', '--export', file, '--team', 'Ana'], { cwd: new URL('../../', import.meta.url), encoding: 'utf8' });

    const count = (f: (e: GateLogEntry) => boolean): string => `${logs.filter((e) => f(e) && e.right).length} right of ${logs.filter(f).length}`;
    const median = (v: number[]): number => {
      const s = [...v].sort((a, b) => a - b);
      const m = s.length >> 1;
      return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
    };
    expect(out).toContain(`runs replayed: 8 (sim version ${SIM_VERSION}); other versions skipped: 1`);
    expect(out).toContain(`rows without bulb, 2 plates: ${count((e) => !e.bulb && e.plates === 2)}`);
    expect(out).toContain(`rows without bulb, 3 plates: ${count((e) => !e.bulb && e.plates === 3)}`);
    expect(out).toContain(`rows with bulb: ${count((e) => e.bulb)}`);
    expect(out).toContain(`median triggerStep - announceStep: ${median(logs.map((e) => e.triggerStep - e.announceStep))} steps`);
    expect(out).toContain(`team, all rounds ${median(team).toFixed(1)} s (4 rounds); others, first three rounds per player ${median(others).toFixed(1)} s (3 rounds)`);
  }, 60000);
});
