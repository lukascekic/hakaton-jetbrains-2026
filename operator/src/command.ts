// Operator commands (ugovor, sections 1 and 8): settings, reset, hide, and
// from task 10 sign-out, admins and iPad links. A retry of the same command
// carries the same changeId; any change to the body makes a new one. An
// answer counts only with our contract header; anything else is a network
// failure and may be retried. The session cookie goes with every same-origin
// request by itself: no Authorization header, no key in the address.
import { HEADER_CONTRACT_VERSION, type AdminsResponse } from '@hakaton/contract';
import type { Fetch } from './logic';

export const SETTINGS_PATH = '/api/op/settings';
export const RESET_PATH = '/api/op/reset';
export const HIDE_PATH = '/api/op/hide';
export const PLAYERS_PATH = '/api/op/players';
export const LOGOUT_PATH = '/api/op/logout';
export const ADMINS_PATH = '/api/op/admins';
export const ADMINS_REMOVE_PATH = '/api/op/admins/remove';
export const LINKS_PATH = '/api/op/links';
export const LINKS_REVOKE_PATH = '/api/op/links/revoke';
export const COMMAND_TIMEOUT_MS = 8000;

export interface Settings {
  eventName: string;
  prizes: string;
  difficulty: number;
  packId: string;
  reviveEnabled: boolean;
  bankRequired: boolean;
}

export const EVENT_NAME_MAX = 60;
export const PRIZES_MAX = 120;

/** UUID v4 from crypto.getRandomValues (ugovor, section 1); works without a secure context. */
export function uuidV4(fill: (a: Uint8Array<ArrayBuffer>) => void = (a) => void crypto.getRandomValues(a)): string {
  const b = new Uint8Array(16);
  fill(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Why the settings cannot be sent, or null when they can. */
export function settingsProblem(s: Settings): string | null {
  const name = s.eventName.trim();
  if (name.length < 1 || name.length > EVENT_NAME_MAX) return `Event name: 1 to ${EVENT_NAME_MAX} characters.`;
  if (s.prizes.length > PRIZES_MAX) return `Prizes: at most ${PRIZES_MAX} characters.`;
  if (![1, 2, 3].includes(s.difficulty)) return 'Difficulty: Easy, Normal or Hard.';
  if (!s.packId) return 'Pick a content pack.';
  return null;
}

/** Exactly the six settings, in the contract's order. */
export function settingsBody(s: Settings, changeId: string): { changeId: string; settings: Settings } {
  return {
    changeId,
    settings: {
      eventName: s.eventName.trim(),
      prizes: s.prizes,
      difficulty: s.difficulty,
      packId: s.packId,
      reviveEnabled: s.reviveEnabled,
      bankRequired: s.bankRequired,
    },
  };
}

/**
 * Remembers the changeId of a command that has not got a final answer. The
 * same command (path and body) gets the same id; a different one a new id.
 */
export class Pending {
  private what: string | null = null;
  private id: string | null = null;

  constructor(private readonly newId: () => string = () => uuidV4()) {}

  idFor(path: string, body: unknown): string {
    const what = `${path} ${JSON.stringify(body)}`;
    if (what !== this.what || !this.id) {
      this.what = what;
      this.id = this.newId();
    }
    return this.id;
  }

  /** After a final answer: the next command is a new one. */
  done(): void {
    this.what = null;
    this.id = null;
  }
}

export type CommandResult =
  | { kind: 'ok'; body: unknown }
  | { kind: 'unauthorized' }
  | { kind: 'rejected'; status: number; error: string; message: string }
  | { kind: 'retry' };

/** One send. Never throws. `retry` means the answer did not count and the same changeId may go again. */
export async function sendCommand(fetchFn: Fetch, method: 'PUT' | 'POST', path: string, body: unknown, signal?: AbortSignal): Promise<CommandResult> {
  try {
    const res = await fetchFn(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (!res.headers.has(HEADER_CONTRACT_VERSION)) return { kind: 'retry' };
    if (res.status === 401) return { kind: 'unauthorized' };
    const parsed: unknown = await res.json().catch(() => null);
    if (res.ok) return { kind: 'ok', body: parsed };
    if (res.status >= 500 || res.status === 429) return { kind: 'retry' };
    const err = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    return {
      kind: 'rejected',
      status: res.status,
      error: typeof err.error === 'string' ? err.error : 'error',
      message: typeof err.message === 'string' ? err.message : '',
    };
  } catch {
    return { kind: 'retry' };
  }
}

export interface OpPlayer {
  playerId: string;
  nick: string;
  hidden: boolean;
  runs: number;
  best: { height: number; verify: string } | null;
}

/** One GET under /api/op: the JSON body, 'unauthorized' on 401, null when the answer does not count. */
async function getJson(fetchFn: Fetch, path: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetchFn(path, { credentials: 'same-origin', cache: 'no-store', signal });
  if (!res.headers.has(HEADER_CONTRACT_VERSION)) return null;
  if (res.status === 401) return 'unauthorized';
  if (!res.ok) return null;
  return res.json();
}

/** GET /api/op/players, checked field by field; null when the answer does not count. */
export async function fetchPlayers(fetchFn: Fetch, signal?: AbortSignal): Promise<OpPlayer[] | 'unauthorized' | null> {
  try {
    const body = await getJson(fetchFn, PLAYERS_PATH, signal);
    if (body === 'unauthorized') return body;
    if (typeof body !== 'object' || body === null || !Array.isArray((body as { players?: unknown }).players)) return null;
    const out: OpPlayer[] = [];
    for (const p of (body as { players: unknown[] }).players) {
      if (typeof p !== 'object' || p === null) return null;
      const r = p as Record<string, unknown>;
      if (typeof r.playerId !== 'string' || typeof r.nick !== 'string' || typeof r.hidden !== 'boolean' || !Number.isInteger(r.runs)) return null;
      const b = r.best as Record<string, unknown> | null | undefined;
      const best = b && Number.isInteger(b.height) && typeof b.verify === 'string' ? { height: b.height as number, verify: b.verify } : null;
      out.push({ playerId: r.playerId, nick: r.nick, hidden: r.hidden, runs: r.runs as number, best });
    }
    return out;
  } catch {
    return null;
  }
}

export type OpAdmin = AdminsResponse['admins'][number];

/** GET /api/op/admins, checked field by field; null when the answer does not count. */
export async function fetchAdmins(fetchFn: Fetch, signal?: AbortSignal): Promise<OpAdmin[] | 'unauthorized' | null> {
  try {
    const body = await getJson(fetchFn, ADMINS_PATH, signal);
    if (body === 'unauthorized') return body;
    const list = typeof body === 'object' && body !== null ? (body as { admins?: unknown }).admins : undefined;
    if (!Array.isArray(list)) return null;
    const out: OpAdmin[] = [];
    for (const a of list) {
      if (typeof a !== 'object' || a === null) return null;
      const r = a as Record<string, unknown>;
      if (typeof r.email !== 'string' || typeof r.owner !== 'boolean' || typeof r.signedIn !== 'boolean') return null;
      out.push({ email: r.email, owner: r.owner, signedIn: r.signedIn });
    }
    return out;
  } catch {
    return null;
  }
}

export const LABEL_MAX = 40;
export const EMAIL_MAX = 254;

/** Why the address cannot be added, or null when it can. The server checks it again. */
export function adminEmailProblem(email: string): string | null {
  const e = email.trim();
  if (e.length < 3 || e.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+$/.test(e)) return 'Enter a Google account email address.';
  return null;
}

/** Why the label cannot be sent, or null when it can. */
export function linkLabelProblem(label: string): string | null {
  const l = label.trim();
  if (l.length < 1 || l.length > LABEL_MAX) return `Label: 1 to ${LABEL_MAX} characters.`;
  return null;
}

/** Players whose nick contains the search, case-insensitive; the list order stays. */
export function filterPlayers(players: readonly OpPlayer[], search: string): OpPlayer[] {
  const q = search.trim().toLowerCase();
  return q ? players.filter((p) => p.nick.toLowerCase().includes(q)) : [...players];
}
