// How players read the gates, from the server's export (order 05-1, point 9).
//
//   node sim/tools/report.ts --export <file.ndjson> [--team nick1,nick2]
//
// Input is the NDJSON of GET /api/op/export (ugovor, section 12). The script
// takes every config_issued (config by configHash) and pack_seen (pack shape
// by packHash), and replays every run_accepted of this SIM_VERSION with its
// round, inputs and steps; CONTINUE counts only when the server used the
// permit (outcome.body.permitUsed). It prints, over all replayed rows:
//   - rows without the bulb, with 2 and with 3 plates: right and total;
//   - rows with the bulb, apart (the practice rows, pairIndex < 0, always
//     have the bulb, so they never count among the rows without it);
//   - the median of triggerStep - announceStep (steps and seconds);
//   - the median round length (steps / 60): over every round of the --team
//     players, and over each other player's first three rounds (per
//     playerId, in ts order).
import { readFileSync } from 'node:fs';
import { restore, SIM_VERSION, view, type GateLogEntry, type Input, type PackShape, type SimConfig } from '../src/index.ts';

interface Line { id: number; ts: number; type: string; body: Record<string, unknown> | null; outcome: { status: number; body: Record<string, unknown> } | null }
interface RunRow { ts: number; playerId: string; nick: string; steps: number; log: GateLogEntry[] }

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function report(text: string, team: readonly string[]): string {
  const configs = new Map<string, SimConfig>();
  const shapes = new Map<string, PackShape>();
  const runs: RunRow[] = [];
  let skipped = 0;
  let missing = 0;
  const lines = text.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Line);
  lines.sort((a, b) => a.id - b.id);
  for (const line of lines) {
    const body = line.body ?? {};
    if (line.type === 'config_issued') {
      const config = body.config as { sim?: SimConfig } | undefined;
      configs.set(String(body.configHash), config?.sim ?? {});
    } else if (line.type === 'pack_seen') {
      shapes.set(String(body.packHash), body.shape as PackShape);
    } else if (line.type === 'run_accepted' && line.outcome?.status === 200) {
      const round = body.round as { seed: number; simVersion: number; configHash: string; packHash: string };
      if (round.simVersion !== SIM_VERSION) {
        skipped += 1;
        continue;
      }
      const config = configs.get(round.configHash);
      const shape = shapes.get(round.packHash);
      if (!config || !shape) {
        missing += 1;
        continue;
      }
      const canContinue = line.outcome.body.permitUsed === true;
      const all = body.inputs as Input[];
      // Without a used permit CONTINUE has no effect, as in replay(..., false).
      const inputs = canContinue ? all : all.filter((x) => x[1] !== 3);
      const steps = Number(body.steps);
      const run = restore({ seed: round.seed, simVersion: round.simVersion }, shape, config, inputs, steps);
      runs.push({ ts: line.ts, playerId: String(body.playerId), nick: String(body.nick ?? ''), steps, log: view(run).gateLog.slice() });
    }
  }

  const two = { right: 0, total: 0 };
  const three = { right: 0, total: 0 };
  const bulb = { right: 0, total: 0 };
  const reading: number[] = [];
  for (const r of runs) {
    for (const e of r.log) {
      const t = e.bulb ? bulb : e.plates === 3 ? three : two;
      t.total += 1;
      if (e.right) t.right += 1;
      reading.push(e.triggerStep - e.announceStep);
    }
  }

  const teamSet = new Set(team);
  const byPlayer = new Map<string, RunRow[]>();
  for (const r of [...runs].sort((a, b) => a.ts - b.ts)) {
    const list = byPlayer.get(r.playerId) ?? [];
    list.push(r);
    byPlayer.set(r.playerId, list);
  }
  const teamLengths: number[] = [];
  const otherLengths: number[] = [];
  for (const list of byPlayer.values()) {
    // The team plays many rounds: all of them count. Everyone else: the first three.
    if (list.some((r) => teamSet.has(r.nick))) for (const r of list) teamLengths.push(r.steps / 60);
    else for (const r of list.slice(0, 3)) otherLengths.push(r.steps / 60);
  }

  const pct = (t: { right: number; total: number }): string => (t.total === 0 ? '-' : `${((100 * t.right) / t.total).toFixed(1)}%`);
  const sec = (v: number | null): string => (v === null ? '-' : `${v.toFixed(1)} s`);
  const readMedian = median(reading);
  return [
    `runs replayed: ${runs.length} (sim version ${SIM_VERSION}); other versions skipped: ${skipped}; without config or pack shape: ${missing}`,
    `rows without bulb, 2 plates: ${two.right} right of ${two.total} (${pct(two)})`,
    `rows without bulb, 3 plates: ${three.right} right of ${three.total} (${pct(three)})`,
    `rows with bulb: ${bulb.right} right of ${bulb.total} (${pct(bulb)})`,
    `median triggerStep - announceStep: ${readMedian === null ? '-' : `${readMedian} steps (${(readMedian / 60).toFixed(2)} s)`}`,
    `median round length: team, all rounds ${sec(median(teamLengths))} (${teamLengths.length} rounds); others, first three rounds per player ${sec(median(otherLengths))} (${otherLengths.length} rounds)`,
  ].join('\n');
}

const args = process.argv.slice(2);
const at = args.indexOf('--export');
if (at >= 0) {
  const file = args[at + 1];
  if (!file) throw new Error('usage: node sim/tools/report.ts --export <file.ndjson> [--team nick1,nick2]');
  const ti = args.indexOf('--team');
  const team = ti >= 0 ? (args[ti + 1] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '') : [];
  console.log(report(readFileSync(file, 'utf8'), team));
}
