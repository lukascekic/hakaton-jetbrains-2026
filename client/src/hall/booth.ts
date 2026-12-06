// The booth entry as the phone sees it (ugovor, section 6), without the DOM.
// Sent only while the code screen is open; never kept on the phone.
import type { Reply } from './flow';

export type BoothResult =
  | { kind: 'banked'; onTable: boolean }
  | { kind: 'wrong'; attemptsLeft: number }
  | { kind: 'wait'; seconds: number }
  | { kind: 'closed'; message: string }
  | { kind: 'offline' };

const CLOSED: Record<string, string> = {
  hour_closed: 'This hour is closed. Play again for the next one.',
  old_event: 'The event was reset.',
  not_found: 'The server does not know this round yet. Try again in a moment.',
  not_your_run: 'This round belongs to another player.',
};

/**
 * One attempt with three digits. The same bankId is sent again after a lost
 * reply, so a retry cannot count twice; a new attempt gets a new bankId.
 */
export async function enterCode(
  digits: readonly number[], run: { runId: string }, me: { playerId: string },
  deps: { call: (method: 'POST', path: string, body: unknown) => Promise<Reply>; uuid: () => string; sleep: (ms: number) => Promise<void> },
): Promise<BoothResult> {
  const body = { bankId: deps.uuid(), playerId: me.playerId, runId: run.runId, code: [...digits] };
  for (let i = 0; i < 3; i += 1) {
    let r: Reply;
    try {
      r = await deps.call('POST', '/api/bank', body);
    } catch {
      await deps.sleep(1000 * 2 ** i);
      continue;
    }
    const json = (r.json ?? {}) as { error?: string; attemptsLeft?: number; retryAfterSec?: number; onTable?: boolean };
    if (r.status === 200) return { kind: 'banked', onTable: json.onTable === true };
    if (r.status === 422 && json.error === 'wrong_code') return { kind: 'wrong', attemptsLeft: json.attemptsLeft ?? 0 };
    if (r.status === 429) return { kind: 'wait', seconds: json.retryAfterSec ?? 60 };
    if (r.status >= 500) { await deps.sleep(1000 * 2 ** i); continue; }
    return { kind: 'closed', message: CLOSED[json.error ?? ''] ?? 'The code could not be entered.' };
  }
  return { kind: 'offline' };
}
