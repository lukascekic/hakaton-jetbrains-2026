// What the player reads about a run. The UI is in English: the texts are the
// table in docs/dizajn.md, section 4; the states are ugovor, section 4, "Šta
// igrač vidi".
import type { RunState } from '../net';

const WHY: Record<string, string> = {
  needs_bank: "Enter the booth code to get on this hour's table",
  late: "This hour's table is closed",
  old_event: 'This event has ended',
  old_version: 'The game was updated, so this round is not on the table',
  permit_invalid: 'The continue was not valid, so this round is not on the table',
};

/** Refusals of POST /api/run, by error code (ugovor, sections 1 and 4). */
const REJECTED: Record<string, string> = {
  invalid: 'This round is not valid, so it was not saved',
  id_conflict: 'This round was already sent in another form',
  too_large: 'This round is too long, so it was not saved',
  bad_signature: 'The round description is not valid, so the round was not saved',
  impossible: 'That height is not possible, so the round was not saved',
  rate_limited: 'Too fast. Wait a moment, then play again',
  not_found: 'The server does not know this round',
};

/** Lines to show for one run state; the first is the main one. */
export function runStateLines(s: RunState): string[] {
  switch (s.kind) {
    case 'saved':
      return ['Saved on this phone, sending'];
    case 'memory':
      return ['Keep this page open until your score is sent'];
    case 'accepted': {
      const lines = [`Saved: ${s.response.height}`];
      const why = s.response.why;
      if (why !== null) lines.push(WHY[why] ?? why);
      return lines;
    }
    case 'rejected':
      return [REJECTED[s.error] ?? `The round was not saved (${s.error})`];
  }
}

/** Lines after the booth code was taken (ugovor, section 6): the run's place on the hour's table. */
export function bankedLines(height: number, onTable: boolean): string[] {
  return [`Saved: ${height}`, onTable ? "You are on this hour's table" : 'Code entered, but this round is not on the table'];
}

/** Contract, section 4: after "old_version" the page loads again. */
export function reloadsAfter(s: RunState): boolean {
  return s.kind === 'accepted' && s.response.why === 'old_version';
}

/** Messages that take the whole screen. */
export const MESSAGES = {
  updating: 'The game is updating. Refresh the page in a minute.',
  noServer: 'No connection to the server. Tap to try again.',
} as const;

/** The recruit's note after the 15 s report (ugovor, section 6). */
export function missionLine(outcome: 'ready' | 'not_alive' | 'failed', forNick: string): string {
  switch (outcome) {
    case 'ready':
      return `Done: ${forNick} is back in the game`;
    case 'not_alive':
      return `You fell before 15 s, so ${forNick} was not revived`;
    case 'failed':
      return `No connection, so ${forNick} was not revived`;
  }
}
