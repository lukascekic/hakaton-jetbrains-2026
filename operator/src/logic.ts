// Operator panel logic, kept apart from the DOM so it can be tested without
// a browser (ugovor, sections 1 and 8). The operator key travels only in the
// Authorization header, never in the address.
import { HEADER_CONTRACT_VERSION, type OpStateResponse } from '@hakaton/contract';

export const OP_KEY_STORAGE = 'game.opKey';
export const OP_STATE_PATH = '/api/op/state';
export const OP_POLL_MS = 5000;
export const OP_TIMEOUT_MS = 8000;

/** nokey: nothing to send yet. Otherwise as on the iPad page. */
export type OpStatus = 'nokey' | 'connecting' | 'ok' | 'offline' | 'unauthorized';

export interface OpState {
  status: OpStatus;
  /** The last state that counted; kept through every failure. */
  data: OpStateResponse | null;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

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

const isInt = (x: unknown): x is number => Number.isInteger(x);
const allInts = (o: unknown, keys: string[]): boolean => isObject(o) && keys.every((k) => isInt(o[k]));
const isTop = (t: unknown): boolean => t === null || (isObject(t) && typeof t.nick === 'string' && isInt(t.height) && typeof t.verify === 'string');

/** Every field the panel reads is checked, so rendering cannot throw on a wrong body. */
export function isOpState(x: unknown): x is OpStateResponse {
  if (!isObject(x) || typeof x.tabletUrl !== 'string') return false;
  const st = x.settings;
  if (!isObject(st) || typeof st.eventName !== 'string' || typeof st.prizes !== 'string' || !isInt(st.difficulty)) return false;
  if (typeof st.packId !== 'string' || typeof st.reviveEnabled !== 'boolean' || typeof st.bankRequired !== 'boolean') return false;
  if (!Array.isArray(x.packs) || !x.packs.every((p) => isObject(p) && typeof p.packId === 'string' && typeof p.title === 'string')) return false;
  const stats = ['playersTotal', 'runsTotal', 'runsThisHour', 'recruitsTotal', 'banksThisHour', 'mismatches', 'notReplayed', 'lateRuns', 'playingNow', 'rejectedSinceStart'];
  if (!allInts(x.stats, stats)) return false;
  if (!Array.isArray(x.hours) || !x.hours.every((h) => isObject(h) && typeof h.label === 'string' && typeof h.final === 'boolean'
    && (h.winner === null || (isObject(h.winner) && typeof h.winner.nick === 'string' && isInt(h.winner.height))) && isTop(h.top))) return false;
  return isObject(x.server) && allInts(x.server, ['epoch', 'restarts', 'events', 'simVersion', 'contractVersion']) && (x.server.verifyMode === 'replay' || x.server.verifyMode === 'lenient');
}

/** One read of GET /api/op/state. Never throws; failures keep the last data. */
export async function pollState(fetchFn: Fetch, key: string, prev: OpState, signal?: AbortSignal): Promise<OpState> {
  const offline: OpState = { status: 'offline', data: prev.data };
  try {
    const res = await fetchFn(OP_STATE_PATH, { headers: { Authorization: `Bearer ${key}` }, cache: 'no-store', signal });
    const kind = classify(res.status, res.headers.has(HEADER_CONTRACT_VERSION));
    if (kind === 'unauthorized') return { status: 'unauthorized', data: prev.data };
    if (kind === 'offline') return offline;
    const body: unknown = await res.json();
    return isOpState(body) ? { status: 'ok', data: body } : offline;
  } catch {
    return offline;
  }
}

/** The address as given if it is http or https, else null: no script links. */
export function safeHttpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export interface OpView {
  tabletUrl: string | null;
  /** One line about the server's health (docs/dizajn.md, section 6). */
  health: string;
}

export function opView(data: OpStateResponse): OpView {
  const st = data.stats;
  return {
    tabletUrl: safeHttpUrl(data.tabletUrl),
    health: `Verify mode: ${data.server.verifyMode} · not replayed ${st.notReplayed} · mismatches ${st.mismatches} · rejected ${st.rejectedSinceStart} · late ${st.lateRuns} · restarts ${data.server.restarts}`,
  };
}

export function statusText(status: OpStatus): string | null {
  switch (status) {
    case 'nokey': return 'Enter the operator key';
    case 'connecting': return 'Connecting…';
    case 'offline': return 'Offline — showing last data';
    case 'unauthorized': return 'Operator key not valid';
    case 'ok': return null;
  }
}
