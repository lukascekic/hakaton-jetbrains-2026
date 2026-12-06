// The hour table (ugovor, section 4, rules 1 to 6) and the hour winner, built
// only from State, so two servers with the same events get the same table.
import type { RunResponse } from '@hakaton/contract';
import type { Ctx } from './ctx';
import { hourBoundary, hourKey, type RunRecord, type State, type Winner } from './state';

export interface TableRow {
  rank: number;
  playerId: string;
  runId: string;
  nick: string;
  height: number;
  verify: RunResponse['verify'];
}

/**
 * Rule 1: no old_event, late, old_version or permit_invalid, and banked when
 * the run's config wanted it. The stand is not built yet, so a run that
 * needs_bank never counts; that leaves exactly the runs with why === null.
 */
const counts = (r: RunRecord): boolean => r.why === null;

export function hourTable(state: State, epoch: number, hour: number, keep: (r: RunRecord) => boolean = () => true): TableRow[] {
  const best = new Map<string, RunRecord>();
  for (const r of state.runsByHour.get(hourKey(epoch, hour)) ?? []) {
    if (!counts(r) || !keep(r) || state.hidden.has(r.playerId)) continue; // rules 1 and 5
    const cur = best.get(r.playerId);
    if (!cur || r.height > cur.height || (r.height === cur.height && r.id < cur.id)) best.set(r.playerId, r); // rule 2
  }
  return [...best.values()]
    .sort((a, b) => b.height - a.height || a.id - b.id) // rule 3
    .map((r, i) => ({
      rank: i + 1, // rule 4
      playerId: r.playerId,
      runId: r.runId,
      nick: state.nicks.get(r.playerId) ?? '',
      height: r.height,
      verify: r.verify,
    }));
}

/** Rule 6. */
export function recordOf(rows: readonly TableRow[]) {
  const top = rows[0];
  return top ? { nick: top.nick, height: top.height, verify: top.verify } : null;
}

/** Only replayed runs that arrived before the boundary can win. */
export function winnerOf(state: State, epoch: number, hour: number): Winner | null {
  const limit = hourBoundary(hour);
  const top = hourTable(state, epoch, hour, (r) => r.verify === 'replay' && r.ts < limit)[0];
  return top ? { playerId: top.playerId, nick: top.nick, height: top.height, runId: top.runId } : null;
}

/**
 * Writes hour_final for every hour with at least one run whose boundary has
 * passed. Called at the start of every /api request and once at start, and by
 * a command handler with the one clock reading it then uses as the ts of its
 * own event: so no action stamped at or after a boundary can be written before
 * that hour's hour_final (task 06, challenge finding 3).
 */
export function closeHours(ctx: Ctx, ts: number = ctx.now()): void {
  for (const [k, runs] of ctx.state.runsByHour) {
    if (ctx.state.finals.has(k)) continue;
    const { epoch, hour } = runs[0]!;
    if (ts < hourBoundary(hour)) continue;
    ctx.record({ ts, type: 'hour_final', key: null, epoch, body: { hour, winner: winnerOf(ctx.state, epoch, hour) }, outcome: null });
  }
}

const hh = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', hourCycle: 'h23' });

/** "HH:00–HH:00" in Europe/Belgrade. */
export function hourLabel(hour: number): string {
  const at = (h: number) => hh.format(new Date(h * 3_600_000)).padStart(2, '0');
  return `${at(hour)}:00–${at(hour + 1)}:00`;
}

/** Seconds until the end of the hour, 0 when it is over. */
export function closesInSec(hour: number, now: number): number {
  return Math.max(0, Math.floor(((hour + 1) * 3_600_000 - now) / 1000));
}
