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

/** Enough of a shape check that rendering cannot throw on a wrong body. */
export function isOpState(x: unknown): x is OpStateResponse {
  return isObject(x) && typeof x.tabletUrl === 'string' && isObject(x.server) && isObject(x.stats);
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

/** The address as given if it is http or https, else null: no javascript: links. */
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
  lines: [label: string, value: string][];
}

export function opView(data: OpStateResponse): OpView {
  return {
    tabletUrl: safeHttpUrl(data.tabletUrl),
    lines: [
      ['Verzija simulacije', String(data.server.simVersion)],
      ['Verzija ugovora', String(data.server.contractVersion)],
      ['Događaji', String(data.server.events)],
      ['Restarti', String(data.server.restarts)],
      ['Neslaganja (mismatches)', String(data.stats.mismatches)],
    ],
  };
}

export function statusText(status: OpStatus): string | null {
  switch (status) {
    case 'nokey': return 'Upiši ključ operatera';
    case 'connecting': return 'Povezivanje';
    case 'offline': return 'nema veze';
    case 'unauthorized': return 'Ključ operatera ne važi';
    case 'ok': return null;
  }
}
