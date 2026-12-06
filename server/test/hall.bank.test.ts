// Rules of the booth entry, from docs/ugovor.md, section 6, with the team
// decision of 2026-12-06: three digits, no extra life.
import { describe, expect, it } from 'vitest';
import {
  BANK_ATTEMPTS_PER_MINUTE, BankAttempts, bankCode, codeForDisplay, codeMatches, decideBank, hourLimitMs, minuteOf,
} from '../src/hall/bank';
import { applyHallEvent, createHallState } from '../src/hall/revive';

const SECRET = 'test-secret-test-secret-test-secret';
const SYMBOLS = 10;
const PLAYER = 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10';
const RUN = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const HOUR = 495_922;
const T0 = HOUR * 3_600_000 + 42_000; // 42 s into the hour
const run = { playerId: PLAYER, epoch: 1, hour: HOUR };

const ask = (over: { now?: number; code?: number[]; run?: typeof run | null; epoch?: number; playerId?: string; bankId?: string } = {}) => {
  const now = over.now ?? T0;
  return decideBank(
    createHallState(), { now, epoch: over.epoch ?? 1 },
    { bankId: over.bankId ?? '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928', playerId: over.playerId ?? PLAYER, runId: RUN, code: over.code ?? bankCode(SECRET, minuteOf(now), SYMBOLS) },
    { run: over.run === undefined ? run : over.run, secret: SECRET, symbols: SYMBOLS, attemptsLeft: 4, onTableOnceBanked: true },
  );
};

describe('booth code', () => {
  it('is three digits, the same for the same minute and secret', () => {
    const minute = minuteOf(T0);
    const code = bankCode(SECRET, minute, SYMBOLS);
    expect(code).toHaveLength(3);
    for (const d of code) expect(Number.isInteger(d) && d >= 0 && d <= 9).toBe(true);
    expect(bankCode(SECRET, minute, SYMBOLS)).toEqual(code);
    expect(bankCode('another-secret-another-secret-12', minute, SYMBOLS)).not.toEqual(code);
  });

  it('changes with the minute', () => {
    const seen = new Set<string>();
    for (let m = 0; m < 30; m++) seen.add(bankCode(SECRET, minuteOf(T0) + m, SYMBOLS).join(''));
    expect(seen.size).toBeGreaterThan(20);
  });

  it('accepts the current and the previous minute, and nothing older or newer', () => {
    const minute = minuteOf(T0);
    expect(codeMatches(SECRET, T0, SYMBOLS, bankCode(SECRET, minute, SYMBOLS))).toBe(true);
    expect(codeMatches(SECRET, T0, SYMBOLS, bankCode(SECRET, minute - 1, SYMBOLS))).toBe(true);
    // Codes of other minutes can repeat by chance (one in a thousand); look for minutes whose code differs from both valid ones.
    const valid = new Set([bankCode(SECRET, minute, SYMBOLS).join(''), bankCode(SECRET, minute - 1, SYMBOLS).join('')]);
    const older = [2, 3, 4, 5].map((k) => bankCode(SECRET, minute - k, SYMBOLS)).find((c) => !valid.has(c.join('')))!;
    const newer = [1, 2, 3, 4].map((k) => bankCode(SECRET, minute + k, SYMBOLS)).find((c) => !valid.has(c.join('')))!;
    expect(codeMatches(SECRET, T0, SYMBOLS, older)).toBe(false);
    expect(codeMatches(SECRET, T0, SYMBOLS, newer)).toBe(false);
  });

  it('refuses a code of the wrong shape', () => {
    expect(codeMatches(SECRET, T0, SYMBOLS, [1, 2])).toBe(false);
    expect(codeMatches(SECRET, T0, SYMBOLS, [1, 2, 10])).toBe(false);
    expect(codeMatches(SECRET, T0, SYMBOLS, [1, 2, -1])).toBe(false);
    expect(codeMatches(SECRET, T0, SYMBOLS, [1, 2, 0.5])).toBe(false);
  });

  it('tells the iPad page when the code changes', () => {
    const at = minuteOf(T0) * 60_000 + 19_000;
    expect(codeForDisplay(SECRET, at, SYMBOLS)).toEqual({ code: bankCode(SECRET, minuteOf(at), SYMBOLS), changesInSec: 41 });
  });
});

describe('booth entry', () => {
  it('accepts the right code and says whether the run is on the table', () => {
    expect(ask()).toEqual({
      ok: true,
      body: { bankId: '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928', status: 'banked', runId: RUN, onTable: true },
    });
  });

  it('refuses a wrong code and says how many attempts are left', () => {
    const right = bankCode(SECRET, minuteOf(T0), SYMBOLS);
    const wrong = [(right[0]! + 1) % 10, right[1]!, right[2]!];
    const previous = bankCode(SECRET, minuteOf(T0) - 1, SYMBOLS);
    if (wrong.join('') === previous.join('')) wrong[0] = (wrong[0]! + 1) % 10;
    expect(ask({ code: wrong })).toEqual({ ok: false, status: 422, error: 'wrong_code', extra: { attemptsLeft: 4 } });
  });

  it('refuses an unknown run, a run of another player and a run from before a reset', () => {
    expect(ask({ run: null })).toMatchObject({ ok: false, status: 404, error: 'not_found' });
    expect(ask({ playerId: '0d9b7f3a-2c44-4e8b-a1f0-5b6c7d8e9f00' })).toMatchObject({ ok: false, status: 422, error: 'not_your_run' });
    expect(ask({ epoch: 2 })).toMatchObject({ ok: false, status: 422, error: 'old_event' });
  });

  it('is on time only strictly before the limit of the hour: the end of the hour plus 120 s', () => {
    const limit = hourLimitMs(HOUR);
    expect(limit).toBe((HOUR + 1) * 3_600_000 + 120_000);
    expect(ask({ now: limit - 1 }).ok).toBe(true);
    expect(ask({ now: limit })).toMatchObject({ ok: false, status: 422, error: 'hour_closed' });
    expect(ask({ now: limit + 1 })).toMatchObject({ ok: false, status: 422, error: 'hour_closed' });
  });

  it('enters a run once: a second bankId for the same run changes nothing', () => {
    const h = createHallState();
    const first = '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928';
    const second = '11111111-1111-4111-8111-111111111111';
    for (const [i, bankId] of [first, second].entries()) {
      const d = ask({ bankId });
      expect(d.ok).toBe(true);
      applyHallEvent(h, {
        id: i + 1, ts: T0 + i * 1000, type: 'banked', key: `bank:${bankId}`, epoch: 1,
        body: { bankId, playerId: PLAYER, runId: RUN, code: [0, 0, 0] }, outcome: { status: 200, body: d.ok ? d.body : {} },
      });
    }
    expect([...h.banked]).toEqual([[RUN, { bankId: first, ts: T0, seq: 1 }]]);
  });
});

describe('booth attempts', () => {
  it('allows five in a minute for one player, and counts players apart', () => {
    const a = new BankAttempts();
    for (let i = 0; i < BANK_ATTEMPTS_PER_MINUTE; i++) {
      expect(a.take(PLAYER, T0 + i * 1000)).toEqual({ allowed: true, left: BANK_ATTEMPTS_PER_MINUTE - 1 - i, retryAfterSec: 0 });
    }
    expect(a.take(PLAYER, T0 + 5000)).toEqual({ allowed: false, left: 0, retryAfterSec: 55 });
    expect(a.take('0d9b7f3a-2c44-4e8b-a1f0-5b6c7d8e9f00', T0 + 5000).allowed).toBe(true);
    // The first attempt leaves the window after 60 s.
    expect(a.take(PLAYER, T0 + 60_000).allowed).toBe(true);
  });
});
