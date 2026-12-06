// The hall layer on the phone: the fall screen with the revive QR code, and
// the recruit's mission. Owner: task 06. Called by client/src/game and
// client/src/ui (task 05) at three points: a fall, page load, the end of a
// recruit's 900 steps. Decisions are in flow.ts; this file only draws.
//
// Design: docs/dizajn.md, section 4 (tel-pad, tel-ozivljavanje). The look is
// deliberately plain here; task 05 owns the styling of the game screens.
import { HEADER_CONTRACT_VERSION, REQUEST_TIMEOUT_MS, type Pack, type RoundConfig, type RoundDescriptor } from '@hakaton/contract';
import type { Input } from '@hakaton/sim';
import qrcode from 'qrcode-generator';
import { identityLocked, initNet, onRunState } from '../net';
import { enterCode, type BoothResult } from './booth';
import { claimMission, reviveIdFrom, reviveFlow, type Deps, type Fall, type FallResult, type FallView, type Mission, type Reply } from './flow';
import { newestFrozen, removeFrozen, type FrozenRun, type KeyValue } from './frozen';

export type { Fall, FallResult, Mission };

/** One request; a reply without our header counts as a network error (ugovor, section 4). */
async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.headers.has(HEADER_CONTRACT_VERSION)) throw new Error(`${res.status} without ${HEADER_CONTRACT_VERSION}`);
    let json: unknown = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/** localStorage, or a map for the life of the page when the phone keeps nothing. */
function storage(): KeyValue {
  try {
    const s = globalThis.localStorage;
    s.setItem('game.probe', '1');
    s.removeItem('game.probe');
    return s;
  } catch {
    const m = new Map<string, string>();
    return {
      get length() { return m.size; },
      key: (i) => [...m.keys()][i] ?? null,
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
    };
  }
}
const store = storage();

/**
 * The newest frozen run whose run has not been finished yet. A run that is
 * already kept for sending (game.cmd.run:{runId}) is over: its frozen record is
 * dropped, so a refresh never offers it again (review 06, finding A1).
 */
function liveFrozen(): FrozenRun | null {
  for (;;) {
    const f = newestFrozen(store, Date.now());
    if (!f) return null;
    let sent = false;
    try { sent = store.getItem(`game.cmd.run:${f.runId}`) !== null; } catch { sent = false; }
    if (!sent) return f;
    removeFrozen(store, f.runId);
  }
}

// A frozen run is kept until its run is answered for good.
onRunState((s) => {
  if (s.kind === 'accepted' || s.kind === 'rejected') removeFrozen(store, s.runId);
});

// ---- wake lock: the QR screen stays on while someone walks over (DR-10) ----

let lock: { release: () => Promise<void> } | null = null;
let wantLock = false;
async function takeLock(): Promise<void> {
  wantLock = true;
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (wl && !lock) lock = await wl.request('screen');
  } catch {
    // not allowed or not there: the screen may go dark; the call goes on
  }
}
function dropLock(): void {
  wantLock = false;
  void lock?.release().catch(() => undefined);
  lock = null;
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wantLock) {
      lock = null; // the browser dropped it while hidden
      void takeLock();
    }
  });
}

// ---- drawing ----

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.style.cssText = css;
  if (text !== undefined) e.textContent = text;
  return e;
}
const PANEL = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;'
  + 'padding:24px;background:#1e1f22;color:#dfe1e5;font:15px/1.4 "JetBrains Mono",ui-monospace,monospace;text-align:center;z-index:10';
const BUTTON = 'min-width:220px;padding:14px 18px;border:0;border-radius:8px;font:700 16px/1 "JetBrains Mono",ui-monospace,monospace;cursor:pointer';

function qrSvg(url: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

function draw(host: HTMLElement, view: FallView, onFinish: () => void): void {
  const box = el('div', PANEL);
  if (view.kind === 'opening') {
    box.append(el('p', 'margin:0', 'Calling for help…'));
  } else if (view.kind === 'waiting') {
    box.append(el('p', 'margin:0;font-weight:700;font-size:20px', 'You fell. Get revived!'));
    box.append(el('p', 'margin:0', view.byNick ? `${view.byNick} is playing for you…` : 'A friend scans this and plays 15 s.'));
    const qr = el('div', 'width:216px;height:216px;padding:8px;background:#fff;border-radius:10px');
    qr.innerHTML = qrSvg(view.joinUrl); // SVG made here from our own URL, never from player text
    box.append(qr);
    const m = Math.floor(view.expiresInSec / 60);
    const s = String(view.expiresInSec % 60).padStart(2, '0');
    box.append(el('p', 'margin:0;font-weight:700', `${m}:${s}`));
    const finish = el('button', `${BUTTON};background:#393b40;color:#dfe1e5`, 'Finish round');
    finish.onclick = onFinish;
    box.append(finish);
  } else if (view.kind === 'countdown') {
    box.append(el('p', 'margin:0', 'Revived!'));
    box.append(el('p', 'margin:0;font-weight:700;font-size:64px', String(view.n)));
  } else {
    box.append(el('p', 'margin:0', view.message));
  }
  host.replaceChildren(box);
}

/** "GET REVIVED" or "Finish round". Resolves true for a revive. */
function choose(host: HTMLElement, online: boolean): Promise<boolean> {
  return new Promise((done) => {
    const box = el('div', PANEL);
    box.append(el('p', 'margin:0;font-weight:700;font-size:20px', 'You fell.'));
    const revive = el('button', `${BUTTON};background:#3574f0;color:#fff`, online ? 'GET REVIVED' : 'No connection');
    revive.disabled = !online;
    revive.onclick = () => done(true);
    const finish = el('button', `${BUTTON};background:#393b40;color:#dfe1e5`, 'Finish round');
    finish.onclick = () => done(false);
    box.append(revive, finish);
    host.replaceChildren(box);
  });
}

function depsFor(host: HTMLElement): Deps {
  let finish: () => void = () => undefined;
  const giveUp = new Promise<void>((ok) => { finish = ok; });
  return {
    call,
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    now: () => Date.now(),
    store,
    uuid: () => crypto.randomUUID(),
    show: (view) => draw(host, view, finish),
    giveUp,
  };
}

// ---- the interface for task 05 ----

/**
 * The player fell. Shows the fall screen in `host` and resolves with what the
 * game does next: on "continue" it adds [fellAtStep, 3, 0] and goes on, then
 * sends the run with this permit and the same runId; on "end" it sends the run.
 * Only at the first fall of a run, and only when the round's config allows
 * revives (docs/dizajn.md, section 1).
 */
export async function onFall(fall: Fall, host: HTMLElement): Promise<FallResult> {
  if (!fall.config.reviveEnabled) return { kind: 'end' };
  const resume = liveFrozen();
  const again = resume && resume.runId === fall.runId ? resume : undefined;
  if (!again) {
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (!(await choose(host, online))) {
      host.replaceChildren();
      return { kind: 'end' };
    }
  }
  const me = await initNet();
  await takeLock();
  try {
    return await reviveFlow(fall, me, depsFor(host), again);
  } finally {
    dropLock();
    host.replaceChildren();
  }
}

/**
 * On page load: the newest run still waiting for its revive, with everything
 * sim.restore needs, its pack included (task 05, note of 06:42). The pack is
 * the one kept under game.pack.{packHash} (ugovor, section 11); content at a
 * hash never changes. `pack` is null only if the phone lost it; then the run
 * cannot be restored and the game drops it with dropFrozen.
 */
export function frozenRun(): (Fall & { reviveId: string; pack: Pack | null }) | null {
  const f = liveFrozen();
  if (!f) return null;
  let pack: Pack | null = null;
  try {
    const raw = store.getItem(`game.pack.${f.round.packHash}`);
    pack = raw ? (JSON.parse(raw) as Pack) : null;
  } catch {
    pack = null;
  }
  return { runId: f.runId, round: f.round, config: f.config, inputs: f.inputs, fellAtStep: f.fellAtStep, height: f.height, reviveId: f.reviveId, pack };
}

/** Gives up on a frozen run, for example when the player starts a new round instead. */
export function dropFrozen(runId: string): void {
  removeFrozen(store, runId);
}

/**
 * On page load with ?r={reviveId}: this phone answers the call. Null when there
 * is no call, the phone cannot be a recruit, or the server refused; then the
 * game opens normally. The ?r= part is removed so a refresh does not answer again.
 */
export async function recruitMission(): Promise<Mission | null> {
  if (typeof location === 'undefined') return null;
  const reviveId = reviveIdFrom(location.search);
  if (!reviveId) return null;
  try { history.replaceState(null, '', location.pathname); } catch { /* keep the address */ }
  const me = await initNet();
  // Only an identity made under a granted lock and kept in storage may answer (review 06, finding A6).
  return claimMission(reviveId, { playerId: me.playerId, nick: me.nick, locked: identityLocked() }, { call });
}

/**
 * After a run is accepted with why "needs_bank": the code screen, a keypad of
 * digits like a phone's (docs/dizajn.md, tel-upis). Resolves when the player
 * entered the code or closed the screen. Sent only while the screen is open.
 */
export function offerBank(response: { runId: string; why: string | null }, host: HTMLElement): Promise<BoothResult | null> {
  if (response.why !== 'needs_bank') return Promise.resolve(null);
  return new Promise((done) => {
    const box = el('div', PANEL);
    const title = el('p', 'margin:0;font-weight:700;font-size:20px', 'Enter the booth code');
    const hint = el('p', 'margin:0', 'Three digits from the iPad at the booth.');
    const shown = el('p', 'margin:0;font:700 36px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:12px', '_ _ _');
    const pad = el('div', 'display:grid;grid-template-columns:repeat(3,72px);gap:10px');
    const digits: number[] = [];
    let busy = false;
    const render = () => { shown.textContent = [0, 1, 2].map((i) => (digits[i] ?? '_')).join(' '); };
    const finish = (r: BoothResult | null) => { host.replaceChildren(); done(r); };
    const submit = async () => {
      busy = true;
      const me = await initNet();
      const r = await enterCode(digits, response, me, { call: (m, p, b) => call(m, p, b), uuid: () => crypto.randomUUID(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)) });
      busy = false;
      digits.length = 0;
      render();
      if (r.kind === 'banked') { hint.textContent = r.onTable ? 'Entered. You are on the table.' : 'Entered.'; setTimeout(() => finish(r), 1500); return; }
      if (r.kind === 'wrong') hint.textContent = `Wrong code. ${r.attemptsLeft} tries left this minute.`;
      else if (r.kind === 'wait') hint.textContent = `Too many tries. Wait ${r.seconds} s.`;
      else if (r.kind === 'offline') hint.textContent = 'No connection. Try again.';
      else { hint.textContent = r.message; setTimeout(() => finish(r), 2500); }
    };
    const key = (label: string, onTap: () => void) => {
      const b = el('button', `${BUTTON};min-width:0;width:72px;height:56px;background:#393b40;color:#dfe1e5;font-size:22px`, label);
      b.onclick = () => { if (!busy) onTap(); };
      return b;
    };
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) pad.append(key(String(n), () => { if (digits.length < 3) { digits.push(n); render(); if (digits.length === 3) void submit(); } }));
    pad.append(key('⌫', () => { digits.pop(); render(); }), key('0', () => { if (digits.length < 3) { digits.push(0); render(); if (digits.length === 3) void submit(); } }), key('✕', () => finish(null)));
    box.append(title, hint, shown, pad);
    host.replaceChildren(box);
  });
}

export type { FrozenRun, RoundConfig, RoundDescriptor, Input, BoothResult };
