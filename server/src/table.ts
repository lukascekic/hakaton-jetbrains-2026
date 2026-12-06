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
 * the run's config wanted it. `why` holds the first reason only, and
 * needs_bank is the last in priority, so a run with needs_bank has no other
 * reason: it counts once it is banked (task 06). A booth entry is accepted only
 * strictly before the hour's boundary, so a banked run also counts for the winner.
 */
const counts = (state: State, r: RunRecord): boolean => r.why === null || (r.why === 'needs_bank' && state.banked.has(r.runId));

export function hourTable(state: State, epoch: number, hour: number, keep: (r: RunRecord) => boolean = () => true): TableRow[] {
  const best = new Map<string, RunRecord>();
  for (const r of state.runsByHour.get(hourKey(epoch, hour)) ?? []) {
    if (!counts(state, r) || !keep(r) || state.hidden.has(r.playerId)) continue; // rules 1 and 5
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
 * passed. Every /api handler calls it with its own ts, after the access check and
 * before anything else, and the server calls it once at start (ugovor, section 12).
 * The one exception is a machine read with OPERATOR_KEY, which only reads (task 10, review A1).
 */
export function closeHours(ctx: Ctx, ts: number = ctx.now()): void {
  for (const [k, runs] of ctx.state.runsByHour) {
    if (ctx.state.finals.has(k)) continue;
    const { epoch, hour } = runs[0]!;
    if (ts < hourBoundary(hour)) continue;
    ctx.record({ ts, type: 'hour_final', key: null, epoch, body: { hour, winner: winnerOf(ctx.state, epoch, hour) }, outcome: null });
  }
}

/**
 * The first run of an hour can itself arrive at or after that hour's boundary.
 * closeHours does not see that hour yet (it has no run), so the run handler
 * calls this right before it records such a run: the hour gets its
 * hour_final (no winner: a late run never counts) before any action stamped at
 * or after its boundary (ugovor, section 12; review 06, finding A3). Only for
 * a run about to be accepted, so a refused one leaves no trace.
 */
export function closeHourOf(ctx: Ctx, ts: number, epoch: number, hour: number): void {
  if (ts < hourBoundary(hour) || ctx.state.finals.has(hourKey(epoch, hour))) return;
  ctx.record({ ts, type: 'hour_final', key: null, epoch, body: { hour, winner: winnerOf(ctx.state, epoch, hour) }, outcome: null });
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
