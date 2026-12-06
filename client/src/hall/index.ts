// The hall layer on the phone: the fall screen with the revive QR code, and
// the recruit's mission. Owner: task 06. Called by client/src/game and
// client/src/ui (task 05) at three points: a fall, page load, the end of a
// recruit's 900 steps. Decisions are in flow.ts; this file only draws.
//
// Design: docs/dizajn.md, section 4 (tel-pad, tel-ozivljavanje). The fall
// screen is the same IDE window as the entry and the end of the round
// (client/src/ui/style.ts, plus hall-style.ts).
import { HEADER_CONTRACT_VERSION, REQUEST_TIMEOUT_MS, type Pack, type RoundConfig, type RoundDescriptor } from '@hakaton/contract';
import type { Input } from '@hakaton/sim';
import qrcode from 'qrcode-generator';
import { identityLocked, initNet, onRunState } from '../net';
import { enterCode, type BoothResult } from './booth';
import { claimMission, fallFlow, reviveIdFrom, type Deps, type Fall, type FallResult, type FallView, type Mission, type Reply } from './flow';
import { newestFrozen, removeFrozen, type FrozenRun, type KeyValue } from './frozen';
import { ensureHallStyle } from './hall-style';
import { IMG } from '../ui/style';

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

/** An element with classes from the "kj" style sheet. */
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function picture(src: string, alt: string, cls = ''): HTMLImageElement {
  const i = node('img', cls);
  i.src = src;
  i.alt = alt;
  i.draggable = false;
  return i;
}

/** The fall screen: an IDE window with the call for a friend and the QR code. */
function draw(host: HTMLElement, view: FallView, line: number, onFinish: () => void): void {
  ensureHallStyle();
  const root = node('div', 'kj kj-rv');
  const top = node('div', 'kj-top');
  const mark = node('div', 'kj-mark');
  mark.append(picture(IMG.logo, 'JetBrains'));
  const tab = node('div', 'kj-tab');
  tab.append(picture(IMG.kotlin, ''), 'Main.kt');
  const ln = node('div', 'kj-ln');
  ln.append(node('small', '', 'Ln'), String(line));
  top.append(mark, tab, node('div', 'kj-spacer'), ln);

  const wrap = node('div', 'kj-wrap');
  const head = node('div', 'kj-rv-head');
  const fell = node('p', 'kj-rv-fell', '// Kodee fell at ');
  fell.append(node('b', '', `line ${line}`));
  head.append(fell, picture(IMG.sad, 'Kodee, sad', 'kj-kodee'));
  wrap.append(head);
  if (view.kind !== 'ended') {
    wrap.append(
      node('p', 'kj-rv-ask', 'Bring a friend to revive you'),
      node('p', 'kj-rv-how', 'They scan this code and play 15 s on their phone. You go on from this height.'),
    );
  }

  const mid = node('div', 'kj-rv-mid');
  let state: readonly [cls: string, text: string];
  if (view.kind === 'opening') {
    mid.append(node('div', 'kj-rv-qr empty', 'Calling for help…'));
    state = ['wait', 'Opening the invite…'];
  } else if (view.kind === 'waiting') {
    const qr = node('div', 'kj-rv-qr');
    qr.innerHTML = qrSvg(view.joinUrl); // SVG made here from our own URL, never from player text
    const m = Math.floor(view.expiresInSec / 60);
    const s = String(view.expiresInSec % 60).padStart(2, '0');
    const time = node('div', 'kj-rv-time');
    time.append(node('small', '', 'Invite expires in'), `${m}:${s}`);
    mid.append(qr, time);
    state = view.byNick ? ['ok', `${view.byNick} is playing for you…`] : ['wait', 'Waiting for a friend to scan…'];
  } else if (view.kind === 'countdown') {
    mid.append(node('div', 'kj-rv-count', String(view.n)));
    state = ['ok', 'Revived! Get ready…'];
  } else {
    state = [view.reason === 'offline' ? 'warn' : 'bad', view.reason === 'expired' ? 'The invite expired. Nobody came in time.' : view.message];
  }
  mid.append(node('div', `kj-state ${state[0]}`, state[1]));
  wrap.append(mid);

  if (view.kind !== 'countdown') {
    const finish = node('button', view.kind === 'ended' ? 'kj-btn' : 'kj-btn kj-rv-quit', 'Finish round');
    finish.type = 'button';
    finish.onclick = () => { finish.classList.add('busy'); onFinish(); };
    wrap.append(finish);
  }
  root.append(top, wrap);
  host.replaceChildren(root);
}

function depsFor(host: HTMLElement, line: number): Deps {
  let finish: () => void = () => undefined;
  const giveUp = new Promise<void>((ok) => { finish = ok; });
  return {
    call,
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    now: () => Date.now(),
    store,
    uuid: () => crypto.randomUUID(),
    show: (view) => draw(host, view, line, finish),
    giveUp,
  };
}

// ---- the interface for task 05 ----

/**
 * The player fell. Opens the revive at once and shows the QR screen in `host`
 * ("Finish round" there gives up); resolves with what the
 * game does next: on "continue" it adds [fellAtStep, 3, 0] and goes on, then
 * sends the run with this permit and the same runId; on "end" it sends the run.
 * Only at the first fall of a run, and only when the round's config allows
 * revives (docs/dizajn.md, section 1).
 */
export async function onFall(fall: Fall, host: HTMLElement): Promise<FallResult> {
  if (!fall.config.reviveEnabled) return { kind: 'end' };
  const resume = liveFrozen();
  const again = resume && resume.runId === fall.runId ? resume : undefined;
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  await takeLock();
  try {
    return await fallFlow(fall, online, () => initNet(), depsFor(host, fall.height), again);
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
