// Operator commands (ugovor, sections 1 and 8): PUT /api/op/settings and
// POST /api/op/reset. A retry of the same command carries the same changeId;
// any change to the body makes a new one. An answer counts only with our
// contract header; anything else is a network failure and may be retried.
import { HEADER_CONTRACT_VERSION } from '@hakaton/contract';
import type { Fetch } from './logic';

export const SETTINGS_PATH = '/api/op/settings';
export const RESET_PATH = '/api/op/reset';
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
export async function sendCommand(fetchFn: Fetch, key: string, method: 'PUT' | 'POST', path: string, body: unknown, signal?: AbortSignal): Promise<CommandResult> {
  try {
    const res = await fetchFn(path, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
