// Operator panel logic, kept apart from the DOM so it can be tested without
// a browser (ugovor, sections 1 and 8). Admins sign in with Google; the
// server keeps the session in an HttpOnly cookie that a same-origin fetch
// sends by itself, so the panel never sends an Authorization header.
import { HEADER_CONTRACT_VERSION, type OpStateResponse, type TabletLink } from '@hakaton/contract';

/** Where the panel used to keep the operator key; only read to delete it (task 10). */
export const OLD_OP_KEY_STORAGE = 'game.opKey';
export const OP_STATE_PATH = '/api/op/state';
/** A plain navigation, not a fetch: Google sends the browser back to /operator/. */
export const LOGIN_PATH = '/api/op/login';
export const OP_POLL_MS = 5000;
export const OP_TIMEOUT_MS = 8000;

/** signedout: no session, or our server said 401. Otherwise as on the iPad page. */
export type OpStatus = 'connecting' | 'ok' | 'offline' | 'signedout';

export interface OpState {
  status: OpStatus;
  /** The last state that counted; kept through every failure but a 401. */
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
const isLink = (l: unknown): boolean => isObject(l) && typeof l.id === 'string' && typeof l.label === 'string' && typeof l.url === 'string';

/** Every field the panel reads is checked, so rendering cannot throw on a wrong body. */
export function isOpState(x: unknown): x is OpStateResponse {
  if (!isObject(x) || (typeof x.tabletUrl !== 'string' && x.tabletUrl !== null)) return false;
  if (x.me !== undefined && !(isObject(x.me) && typeof x.me.email === 'string' && typeof x.me.owner === 'boolean')) return false;
  if (x.tabletLinks !== undefined && !(Array.isArray(x.tabletLinks) && x.tabletLinks.every(isLink))) return false;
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

/**
 * One read of GET /api/op/state. Never throws. A 401 drops the data (no
 * session: nothing from it stays in the page); other failures keep it.
 */
export async function pollState(fetchFn: Fetch, prev: OpState, signal?: AbortSignal): Promise<OpState> {
  const offline: OpState = { status: 'offline', data: prev.data };
  try {
    const res = await fetchFn(OP_STATE_PATH, { credentials: 'same-origin', cache: 'no-store', signal });
    const kind = classify(res.status, res.headers.has(HEADER_CONTRACT_VERSION));
    if (kind === 'unauthorized') return { status: 'signedout', data: null };
    if (kind === 'offline') return offline;
    const body: unknown = await res.json();
    return isOpState(body) ? { status: 'ok', data: body } : offline;
  } catch {
    return offline;
  }
}

/** Google sent the browser back with #login=denied: the account is not an admin. */
export function loginDenied(hash: string): boolean {
  return new URLSearchParams(hash.replace(/^#/, '')).get('login') === 'denied';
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

export interface LinkView {
  id: string;
  label: string;
  /** The link's address if it is http or https, else null. */
  url: string | null;
}

export interface OpView {
  tabletUrl: string | null;
  /** Why there is no booth screen link, or null when there is one. */
  noLink: string | null;
  links: LinkView[];
  /** One line about the server's health (docs/dizajn.md, section 6). */
  health: string;
}

export const NO_ACTIVE_LINK = 'No active iPad link — create one below';
export const BAD_LINK = 'The server gave no valid booth screen address.';

export function opView(data: OpStateResponse): OpView {
  const st = data.stats;
  const tabletUrl = data.tabletUrl === null ? null : safeHttpUrl(data.tabletUrl);
  const links: TabletLink[] = data.tabletLinks ?? [];
  return {
    tabletUrl,
    noLink: tabletUrl !== null ? null : data.tabletUrl === null ? NO_ACTIVE_LINK : BAD_LINK,
    links: links.map((l) => ({ id: l.id, label: l.label, url: safeHttpUrl(l.url) })),
    health: `Verify mode: ${data.server.verifyMode} · not replayed ${st.notReplayed} · mismatches ${st.mismatches} · rejected ${st.rejectedSinceStart} · late ${st.lateRuns} · restarts ${data.server.restarts}`,
  };
}

export function statusText(status: OpStatus): string | null {
  switch (status) {
    case 'signedout': return 'Not signed in';
    case 'connecting': return 'Connecting…';
    case 'offline': return 'Offline — showing last data';
    case 'ok': return null;
  }
}
