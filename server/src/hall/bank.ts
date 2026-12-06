// Entering a result at the booth (docs/ugovor.md, section 6): the rules,
// without HTTP and without storage. The code is three symbols computed from
// the server's secret and the minute, so it survives a restart with nothing
// stored. The codes of the current and of the previous minute are valid.
//
// Team decision of 2026-12-06 (task 02): the entry gives a place on the hour
// table and nothing else. There is no extra life.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Accepted, Ctx, HallState, Refusal } from './revive';

export const BANK_CODE_LENGTH = 3;
export const BANK_ATTEMPTS_PER_MINUTE = 5;
/** One limit for a run, a booth entry and the winner: the end of the hour plus 120 s. */
export const HOUR_GRACE_MS = 120_000;

export const hourLimitMs = (hour: number): number => (hour + 1) * 3_600_000 + HOUR_GRACE_MS;
export const minuteOf = (nowMs: number): number => Math.floor(nowMs / 60_000);

/** The code of one minute: three numbers from 0 to symbols - 1. */
export function bankCode(secret: string, minute: number, symbols: number): number[] {
  const mac = createHmac('sha256', secret).update(`bank-code:v1|${minute}`).digest();
  const code: number[] = [];
  // Four bytes for a symbol: with ten symbols the bias is far below anything a guess could use.
  for (let i = 0; i < BANK_CODE_LENGTH; i++) code.push(mac.readUInt32BE(i * 4) % symbols);
  return code;
}

const sameCode = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && timingSafeEqual(Uint8Array.from(a), Uint8Array.from(b));

/** True for the code of the current minute and of the one before it. */
export function codeMatches(secret: string, nowMs: number, symbols: number, code: readonly number[]): boolean {
  if (code.length !== BANK_CODE_LENGTH || code.some((d) => !Number.isInteger(d) || d < 0 || d >= symbols)) return false;
  const minute = minuteOf(nowMs);
  return sameCode(code, bankCode(secret, minute, symbols)) || sameCode(code, bankCode(secret, minute - 1, symbols));
}

/** What the iPad page shows: the current code and the seconds until it changes. */
export function codeForDisplay(secret: string, nowMs: number, symbols: number): { code: number[]; changesInSec: number } {
  return { code: bankCode(secret, minuteOf(nowMs), symbols), changesInSec: 60 - (Math.floor(nowMs / 1000) % 60) };
}

/**
 * At most five attempts a minute for one player. Kept in memory only, on
 * purpose: a rejected action leaves no event, and counters start from zero
 * after a restart (docs/arhitektura.md, section 3).
 */
export class BankAttempts {
  private readonly byPlayer = new Map<string, number[]>();

  /** Counts this attempt. allowed is false from the sixth one inside 60 s. */
  take(playerId: string, nowMs: number): { allowed: boolean; left: number; retryAfterSec: number } {
    const recent = (this.byPlayer.get(playerId) ?? []).filter((t) => nowMs - t < 60_000);
    if (recent.length >= BANK_ATTEMPTS_PER_MINUTE) {
      this.byPlayer.set(playerId, recent);
      return { allowed: false, left: 0, retryAfterSec: Math.max(1, Math.ceil((recent[0]! + 60_000 - nowMs) / 1000)) };
    }
    recent.push(nowMs);
    this.byPlayer.set(playerId, recent);
    return { allowed: true, left: BANK_ATTEMPTS_PER_MINUTE - recent.length, retryAfterSec: 0 };
  }
}

export interface BankRequest { bankId: string; playerId: string; runId: string; code: readonly number[] }
export interface BankResponse { bankId: string; status: 'banked'; runId: string; onTable: boolean }

/** What the route knows about the run being entered; null when the run is unknown. */
export interface RunFacts { playerId: string; epoch: number; hour: number }

/**
 * POST /api/bank. The route takes one attempt from BankAttempts first and
 * passes what is left. A run that is already entered gets 200 again for a new
 * bankId; the first entry stands (applyHallEvent keeps it).
 */
export function decideBank(
  _h: HallState, ctx: Ctx, req: BankRequest,
  facts: { run: RunFacts | null; secret: string; symbols: number; attemptsLeft: number; onTableOnceBanked: boolean },
): Accepted<BankResponse> | Refusal {
  const { run } = facts;
  if (!run) return { ok: false, status: 404, error: 'not_found' };
  if (run.playerId !== req.playerId) return { ok: false, status: 422, error: 'not_your_run' };
  if (run.epoch !== ctx.epoch) return { ok: false, status: 422, error: 'old_event' };
  // On time only when strictly before the limit of the run's hour.
  if (ctx.now >= hourLimitMs(run.hour)) return { ok: false, status: 422, error: 'hour_closed' };
  if (!codeMatches(facts.secret, ctx.now, facts.symbols, req.code)) {
    return { ok: false, status: 422, error: 'wrong_code', extra: { attemptsLeft: facts.attemptsLeft } };
  }
  return { ok: true, body: { bankId: req.bankId, status: 'banked', runId: req.runId, onTable: facts.onTableOnceBanked } };
}
