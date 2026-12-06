// The phone's link to the server. Owner: task 06; in task 04, order 04-2.
//
// THE SIGNATURES BELOW ARE FROZEN (task 04, phase 0). client/src/game and
// client/src/ui (order 04-1) call only these. Whoever must change one tells
// the lead of task 04 first.
//
// Identity under navigator.locks, GET /api/round with the saved copy as the
// fallback, runs kept in localStorage under game.cmd.run:{runId} before the
// first send and resent by the phone rule (ugovor, sections 1 and 11). Only
// responses that carry X-Contract-Version count as the server's. Every
// localStorage access is in try/catch; when storage fails, data lives in memory.
import {
  CONTRACT_VERSION, HEADER_CONTRACT_VERSION, NICK_RE, REQUEST_TIMEOUT_MS, RETRY_DELAYS_SEC,
  type Pack, type RoundConfig, type RoundDescriptor, type RoundResponse, type RunRequest, type RunResponse,
} from '@hakaton/contract';
import type { Input } from '@hakaton/sim';

export interface Identity {
  playerId: string;
  nick: string;
  /** false: the phone cannot keep data; the UI shows "Ne zatvaraj stranicu dok se rezultat ne pošalje". */
  storageOk: boolean;
}

export interface RoundInfo {
  round: RoundDescriptor;
  config: RoundConfig;
  pack: Pack;
  hourClosesInSec: number;
  /** true when the server could not be reached and the last saved round is used. */
  fromCache: boolean;
}

export interface FinishedRun {
  round: RoundDescriptor;
  steps: number;
  inputs: readonly Input[];
  claim: { height: number; hash: string };
  /** Task 06: the revive permit of a continued run (ugovor, section 6). */
  permit?: { kind: 'revive'; id: string };
  /** Task 06: a run id chosen before the run ends (a frozen run keeps it). Without it, submitRun makes one. */
  runId?: string;
}

/** What the player sees about one run (ugovor, section 4, "Šta igrač vidi"). */
export type RunState =
  | { kind: 'saved'; runId: string } // "Sačuvano na telefonu, šalje se"
  | { kind: 'memory'; runId: string } // "Ne zatvaraj stranicu dok se rezultat ne pošalje"
  | { kind: 'accepted'; runId: string; response: RunResponse } // "Upisano: {height}", plus the text for `why`
  | { kind: 'rejected'; runId: string; error: string }; // text by error code

// ---- storage: localStorage, or memory for the keys it would not take ----

const K_PLAYER = 'game.player';
const K_NICK = 'game.nick';
const K_ROUND = 'game.round';
const K_PACK = 'game.pack.';
const K_RUN = 'game.cmd.run:';

/** Keys that localStorage refused; they live only as long as the page. */
const memory = new Map<string, string>();

function put(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, value);
    return false;
  }
}

function get(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remove(key: string): void {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to remove
  }
}

function keysWith(prefix: string): string[] {
  const out = new Set([...memory.keys()].filter((k) => k.startsWith(prefix)));
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(prefix)) out.add(k);
    }
  } catch {
    // memory only
  }
  return [...out];
}

function parse<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ---- identity ----

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** UUID v4 from crypto.getRandomValues (ugovor, section 1); randomUUID needs a secure context. */
function uuid4(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function newNick(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 9000;
  return `Kodee-${1000 + n}`;
}

/** Reads game.player or makes it; without a lock, writes and reads again (ugovor, section 11). */
function readOrMakePlayer(): string {
  const found = get(K_PLAYER);
  if (found !== null && UUID_RE.test(found)) return found;
  const made = uuid4();
  put(K_PLAYER, made);
  const again = get(K_PLAYER);
  return again !== null && UUID_RE.test(again) ? again : made;
}

/** True only when this page read or made game.player under a lock the browser granted, and keeps it (task 06, review A6). */
let lockedIdentity = false;

async function playerUnderLock(): Promise<string> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator).locks : undefined;
  if (locks && typeof locks.request === 'function') {
    try {
      let granted = false;
      const id = await locks.request('game.player', async () => {
        granted = true;
        return readOrMakePlayer();
      });
      // Under a lock but without storage, two tabs could still hold two ids in memory.
      lockedIdentity = granted && storageWorks(id);
      return id;
    } catch {
      // the lock failed; same as no lock
    }
  }
  return readOrMakePlayer();
}

/**
 * Task 06: may this phone answer a revive call? Only an identity made under a
 * granted browser lock and kept in storage counts (ugovor, sections 6 and 11).
 * Call after initNet.
 */
export function identityLocked(): boolean {
  return lockedIdentity;
}

function storageWorks(playerId: string): boolean {
  try {
    localStorage.setItem(K_PLAYER, playerId);
    return localStorage.getItem(K_PLAYER) === playerId;
  } catch {
    return false;
  }
}

let me: Identity | null = null;

function makeIdentity(playerId: string): Identity {
  const saved = get(K_NICK);
  const nick = saved !== null && NICK_RE.test(saved) ? saved : newNick();
  if (saved !== nick) put(K_NICK, nick);
  return { playerId, nick, storageOk: storageWorks(playerId) };
}

/** For submitRun before initNet: no lock, but the same rule as a browser without locks. */
function identityNow(): Identity {
  if (!me) me = makeIdentity(readOrMakePlayer());
  return me;
}

// ---- requests ----

class NetError extends Error {}

/** One request, at most 8 s. A response without X-Contract-Version is a network error. */
async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: unknown; contract: number }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.headers.has(HEADER_CONTRACT_VERSION)) throw new NetError(`${res.status} without ${HEADER_CONTRACT_VERSION}`);
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // A cut or broken body of a 2xx is not a confirmation: the caller must send again.
      if (res.status >= 200 && res.status < 300) throw new NetError(`${res.status} with an unreadable body`);
      json = null;
    }
    return { status: res.status, json, contract: Number(res.headers.get(HEADER_CONTRACT_VERSION)) };
  } finally {
    clearTimeout(timer);
  }
}

// ---- round ----

async function packFor(data: RoundResponse): Promise<Pack> {
  const key = K_PACK + data.round.packHash;
  const saved = parse<Pack>(get(key));
  if (saved) return saved;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(data.packUrl, { signal: ctrl.signal });
    if (!res.ok) throw new NetError(`pack ${res.status}`);
    const text = await res.text();
    const pack = JSON.parse(text) as Pack;
    if (pack.packId !== data.round.packId) throw new NetError('pack does not match the round');
    put(key, text);
    return pack;
  } finally {
    clearTimeout(timer);
  }
}

// ---- commands ----

interface Command { path: string; body: { runId: string } & Record<string, unknown> }
interface Pending { attempts: number; timer: ReturnType<typeof setTimeout> | null; busy: boolean }

const pending = new Map<string, Pending>();
const listeners = new Set<(s: RunState) => void>();

function emit(s: RunState): void {
  for (const l of listeners) {
    try {
      l(s);
    } catch {
      // a listener's failure is not the network's
    }
  }
}

function retryLater(key: string, p: Pending, atLeastSec: number): void {
  const step = RETRY_DELAYS_SEC[Math.min(p.attempts, RETRY_DELAYS_SEC.length - 1)]!;
  p.attempts += 1;
  p.timer = setTimeout(() => void send(key), Math.max(step, atLeastSec) * 1000);
}

/** A confirmation counts only when it is a whole RunResponse for this run. */
function isRunResponse(v: unknown, runId: string): v is RunResponse {
  const r = v as Partial<RunResponse> | null;
  return r !== null && typeof r === 'object' && r.runId === runId && r.status === 'accepted'
    && typeof r.height === 'number' && typeof r.verify === 'string' && typeof r.onTable === 'boolean'
    && (r.why === null || typeof r.why === 'string');
}

/** Sends one stored command. 2xx and other 4xx end it; 408, 429, 5xx and network errors keep it. */
async function send(key: string): Promise<void> {
  let p = pending.get(key);
  if (!p) pending.set(key, (p = { attempts: 0, timer: null, busy: false }));
  if (p.busy) return;
  if (p.timer !== null) clearTimeout(p.timer);
  p.timer = null;

  const raw = get(key);
  const cmd = parse<Command>(raw);
  if (!cmd || typeof cmd.path !== 'string' || typeof cmd.body?.runId !== 'string') {
    // Another tab finished it, or it is unreadable.
    if (raw !== null) remove(key);
    pending.delete(key);
    return;
  }
  const runId = cmd.body.runId;
  p.busy = true;
  let waitSec = 0;
  try {
    const res = await call('POST', cmd.path, cmd.body);
    if (res.status >= 200 && res.status < 300) {
      if (!isRunResponse(res.json, runId)) throw new NetError('2xx without a whole RunResponse');
      remove(key);
      pending.delete(key);
      emit({ kind: 'accepted', runId, response: res.json });
      return;
    }
    // A server on an older contract (for example right after a rollback) may refuse what a newer
    // one accepts; that refusal is not final, so the run stays and is sent again (review 06, B2).
    const olderServer = Number.isFinite(res.contract) && res.contract < CONTRACT_VERSION;
    if (res.status !== 408 && res.status !== 429 && res.status < 500 && !olderServer) {
      remove(key);
      pending.delete(key);
      const error = (res.json as { error?: unknown } | null)?.error;
      emit({ kind: 'rejected', runId, error: typeof error === 'string' ? error : String(res.status) });
      return;
    }
    const after = (res.json as { retryAfterSec?: unknown } | null)?.retryAfterSec;
    if (typeof after === 'number' && after > 0) waitSec = after;
  } catch {
    // timeout, network error, or not our server
  } finally {
    p.busy = false;
  }
  retryLater(key, p, waitSec);
}

function sendAllNow(): void {
  for (const key of keysWith(K_RUN)) void send(key);
}

let started = false;
function startSending(): void {
  if (started) return;
  started = true;
  if (typeof addEventListener === 'function') addEventListener('online', sendAllNow);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sendAllNow();
    });
  }
  sendAllNow(); // runs kept by an earlier page load
}

// ---- the frozen interface ----

/** Identity of this browser profile. Never throws, also without storage. */
export async function initNet(): Promise<Identity> {
  if (!me) {
    const playerId = await playerUnderLock();
    if (!me) me = makeIdentity(playerId);
  }
  startSending();
  registerServiceWorker();
  return me;
}

/**
 * Task 06: the service worker keeps the game for a phone without a network
 * (docs/arhitektura.md, section 4). An add-on (I7): registered only where it
 * exists, and nothing waits for it.
 */
let swAsked = false;
function registerServiceWorker(): void {
  if (swAsked || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  swAsked = true;
  // /sw, not /sw.js: Cloudflare would give a .js path four hours in the browser cache.
  void navigator.serviceWorker.register('/sw', { scope: '/' }).catch(() => undefined);
}

/** The round to play next. Throws only when there is neither a server nor a saved round. */
export async function loadRound(): Promise<RoundInfo> {
  const id = await initNet();
  try {
    const res = await call('GET', `/api/round?player=${encodeURIComponent(id.playerId)}`);
    if (res.status === 200) {
      const data = res.json as RoundResponse;
      const pack = await packFor(data);
      put(K_ROUND, JSON.stringify(data));
      if (data.nick !== null && NICK_RE.test(data.nick)) {
        id.nick = data.nick;
        put(K_NICK, data.nick);
      }
      return { round: data.round, config: data.config, pack, hourClosesInSec: data.hourClosesInSec, fromCache: false };
    }
  } catch {
    // fall back to the saved round
  }
  const saved = parse<RoundResponse>(get(K_ROUND));
  const pack = saved ? parse<Pack>(get(K_PACK + saved.round.packHash)) : null;
  if (!saved || !pack) throw new Error('No server and no saved round.');
  return { round: saved.round, config: saved.config, pack, hourClosesInSec: saved.hourClosesInSec, fromCache: true };
}

/** Keeps the run and starts sending it. Returns the first state at once; later states go to onRunState. */
export function submitRun(run: FinishedRun): RunState {
  const id = identityNow();
  const runId = run.runId ?? uuid4();
  const body: RunRequest = {
    runId,
    playerId: id.playerId,
    nick: id.nick,
    round: run.round,
    steps: run.steps,
    inputs: run.inputs.map((x) => [x[0], x[1], x[2]] as [number, number, number]),
    claim: { height: run.claim.height, hash: run.claim.hash },
    ...(run.permit ? { permit: { kind: run.permit.kind, id: run.permit.id } } : {}),
  };
  const key = K_RUN + runId;
  // The first body kept under a runId stands (task 06, review A1): a frozen run
  // resumed after a refresh must not replace the run that is already waiting.
  if (get(key) !== null) {
    void send(key);
    return { kind: 'saved', runId };
  }
  // Kept before the first send (ugovor, section 11).
  const kept = put(key, JSON.stringify({ path: '/api/run', body }));
  void send(key);
  return kept ? { kind: 'saved', runId } : { kind: 'memory', runId };
}

/**
 * Task 06: report the height for the iPad tower every 2 s while a run lasts
 * (POST /api/pos, ugovor, section 5). Never retried, never stored. Calls
 * more often than every 2 s are dropped here, so the game may call it every frame.
 */
let lastPositionAt = -Infinity;
export function reportPosition(height: number): void {
  const now = Date.now();
  if (now - lastPositionAt < 2000) return;
  lastPositionAt = now;
  if (!me) return; // no identity yet: nothing to report
  const saved = parse<RoundResponse>(get(K_ROUND));
  if (!saved) return;
  const body = { playerId: me.playerId, nick: me.nick, hour: saved.round.hour, height: Math.max(0, Math.floor(height)) };
  // Fire and forget: a lost position is replaced by the next one in 2 s.
  void call('POST', '/api/pos', body).catch(() => undefined);
}

export type NickChange = 'saved' | 'invalid' | 'failed';

/**
 * Changes the nickname (ugovor, section 2): POST /api/player with a new
 * changeId, sent while the entry screen edits the name (Luka, 2026-12-06).
 * The phone keeps the new name only after the server saved it; on 'failed'
 * the player may try again, which is a new change.
 */
export async function changeNick(nick: string): Promise<NickChange> {
  const name = nick.trim();
  if (!NICK_RE.test(name)) return 'invalid';
  const id = identityNow();
  try {
    const res = await call('POST', '/api/player', { changeId: uuid4(), playerId: id.playerId, nick: name });
    if (res.status === 200) {
      put(K_NICK, name);
      id.nick = name;
      return 'saved';
    }
    return res.status === 400 ? 'invalid' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Subscribes to state changes of every run this page sends. Returns an unsubscribe function. */
export function onRunState(listener: (s: RunState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
