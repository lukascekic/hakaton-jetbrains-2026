// iPad page logic, kept apart from the DOM so it can be tested without a
// browser (ugovor, sections 1 and 7).
import { HEADER_CONTRACT_VERSION, HEADER_DISPLAY_KEY, type TabletResponse } from '@hakaton/contract';

export const DISPLAY_KEY_STORAGE = 'game.displayKey';
export const TABLET_PATH = '/api/tablet';
export const POLL_MS = 1000;
/** A request that hangs longer than this counts as a network error. */
export const TABLET_TIMEOUT_MS = 3000;

/**
 * connecting: no answer yet. offline: the last read did not count (network
 * error, an answer without our header, any other status). unauthorized: our
 * server said 401.
 */
export type TabletStatus = 'connecting' | 'ok' | 'offline' | 'unauthorized';

export interface TabletState {
  status: TabletStatus;
  /** The last picture that counted; kept through every failure. */
  snapshot: TabletResponse | null;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function readKeyFromHash(hash: string): string | null {
  const key = new URLSearchParams(hash.replace(/^#/, '')).get('k')?.trim();
  return key ? key : null;
}

/** The key in the address wins and is stored; then the address is cleared. */
export function chooseKey(hash: string, stored: string | null): { key: string | null; store: boolean; clearHash: boolean } {
  const fromHash = readKeyFromHash(hash);
  if (fromHash) return { key: fromHash, store: true, clearHash: true };
  return { key: stored, store: false, clearHash: false };
}

/** Only an answer with our contract header counts (ugovor, section 1). */
export function classify(status: number, hasContractHeader: boolean): 'ok' | 'offline' | 'unauthorized' {
  if (!hasContractHeader) return 'offline';
  if (status === 200) return 'ok';
  if (status === 401) return 'unauthorized';
  return 'offline';
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Enough of a shape check that rendering cannot throw on a wrong body. */
export function isTabletResponse(x: unknown): x is TabletResponse {
  if (!isObject(x)) return false;
  if (typeof x.joinUrl !== 'string' || (x.verifyMode !== 'replay' && x.verifyMode !== 'lenient')) return false;
  if (!isObject(x.hour) || typeof x.hour.label !== 'string') return false;
  if (!Array.isArray(x.table) || !x.table.every((r) => isObject(r) && typeof r.rank === 'number' && isEntry(r))) return false;
  return x.record === null || isEntry(x.record);
}

function isEntry(x: unknown): boolean {
  return isObject(x) && typeof x.nick === 'string' && typeof x.height === 'number' && typeof x.verify === 'string';
}

/** One read of GET /api/tablet. Never throws; failures keep the last picture. */
export async function poll(fetchFn: Fetch, key: string | null, prev: TabletState, signal?: AbortSignal): Promise<TabletState> {
  const headers: Record<string, string> = {};
  if (key) headers[HEADER_DISPLAY_KEY] = key;
  const offline: TabletState = { status: 'offline', snapshot: prev.snapshot };
  try {
    const res = await fetchFn(TABLET_PATH, { headers, cache: 'no-store', signal });
    const kind = classify(res.status, res.headers.has(HEADER_CONTRACT_VERSION));
    if (kind === 'unauthorized') return { status: 'unauthorized', snapshot: prev.snapshot };
    if (kind === 'offline') return offline;
    const body: unknown = await res.json();
    return isTabletResponse(body) ? { status: 'ok', snapshot: body } : offline;
  } catch {
    return offline;
  }
}

export interface RowView {
  rank: number;
  nick: string;
  height: number;
  /** The server did not replay this run. */
  flagged: boolean;
}

export function rows(data: TabletResponse): RowView[] {
  return data.table.map((r) => ({ rank: r.rank, nick: r.nick, height: r.height, flagged: r.verify !== 'replay' }));
}

export function recordView(data: TabletResponse): { nick: string; height: number; flagged: boolean } | null {
  const r = data.record;
  return r ? { nick: r.nick, height: r.height, flagged: r.verify !== 'replay' } : null;
}
