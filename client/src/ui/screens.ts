// Screens around the game (dizajn, section 4): the entry (tel-ulaz), the end of
// a round (tel-kraj), a plain message and a short note. Each is an IDE window;
// the look is in style.ts. Player text (the nickname) and pack text go in as
// text nodes only, never as markup.
import type { RunResponse } from '@hakaton/contract';
import type { RunState } from '../net';
import type { Lesson } from './lesson';
import { ensureStyle, IMG } from './style';
import { bankedLines, runStateLines } from './texts';

/** Taps this soon after the end screen appears are the thumb still steering, not a choice. */
const END_TAP_GUARD_MS = 500;
const TOAST_MS = 3000;

// ---- small drawings: our own constant markup, never text from outside ----

const RUN = '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M5 3l14 8-14 8z" fill="currentColor"/></svg>';
const CHECK = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.6 10.4l3 3 5.8-6.6" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CROSS = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/></svg>';
const SENDING = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 14.6V6M6.4 9.4L10 5.8l3.6 3.6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const WARNING = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.2l8.3 15H1.7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4.4M10 14.8v.4" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>';
const BULB = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 1.6a4.6 4.6 0 0 0-2.7 8.3v1.6h5.4V9.9A4.6 4.6 0 0 0 8 1.6z" fill="rgba(242,197,92,0.25)"/><path d="M6 14h4"/></svg>';

/** Problem pictures (dizajn, section 3), one line in a 32x32 field; drawn in design/proba.html. */
const ENEMY: Record<string, string> = {
  ghost: '<path d="M6 28V14a10 10 0 0 1 20 0v14l-4-4-3 4-3-4-3 4-3-4z"/><circle cx="12" cy="14" r="1.6" fill="currentColor"/><circle cx="20" cy="14" r="1.6" fill="currentColor"/>',
  bomb: '<circle cx="14" cy="19" r="9"/><path d="M20 12l5-5M25 3v3M29 7h-3M28 4l-2 2"/>',
  clone: '<rect x="4" y="11" width="16" height="16" rx="2"/><rect x="12" y="4" width="16" height="16" rx="2"/>',
  lock: '<rect x="7" y="14" width="18" height="13" rx="2"/><path d="M11 14v-4a5 5 0 0 1 10 0v4"/>',
  maze: '<path d="M4 4h24v24H4V10h18v12H10v-6h6"/>',
  mask: '<path d="M4 8q12-5 24 0 0 14-12 20Q4 22 4 8z"/><path d="M9 14h5M18 14h5"/>',
  leak: '<path d="M16 4s-9 11-9 16a9 9 0 0 0 18 0c0-5-9-16-9-16z"/>',
  robot: '<rect x="6" y="10" width="20" height="16" rx="3"/><path d="M16 10V5"/><circle cx="16" cy="4" r="1.5"/><path d="M11 16v3M21 16v3M12 23h8"/>',
  clock: '<circle cx="16" cy="16" r="12"/><path d="M16 9v7l5 3"/>',
};
/** For a picture name this page does not know. */
const ENEMY_OTHER = '<circle cx="16" cy="16" r="11"/><path d="M16 9.5v8M16 22v.5"/>';

function enemySvg(name: string): string {
  const body = Object.hasOwn(ENEMY, name) ? ENEMY[name]! : ENEMY_OTHER;
  return `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// ---- DOM helpers ----

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** One of the constant drawings above as an element. */
function drawing(markup: string): Element {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstElementChild!;
}

function img(src: string, cls: string, alt: string): HTMLImageElement {
  const i = el('img', cls);
  i.src = src;
  i.alt = alt;
  i.draggable = false;
  return i;
}

/**
 * A tap on a button: pointerdown, so the answer is in the same frame, and a
 * click without a pointer (keyboard). Taps before guardMs has passed are ignored.
 */
function onTap(target: HTMLElement, guardMs: number, fn: () => void): void {
  const since = performance.now();
  const fire = (): void => {
    if (performance.now() - since >= guardMs) fn();
  };
  target.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fire();
  });
  target.addEventListener('click', (e) => {
    if (e.detail === 0) fire();
  });
}

/** An empty IDE window over the host: the top bar with the caret line. */
function ideWindow(host: HTMLElement, line: number): HTMLDivElement {
  ensureStyle();
  const root = el('div', 'kj');
  const top = el('div', 'kj-top');
  const mark = el('div', 'kj-mark');
  mark.append(img(IMG.logo, '', 'JetBrains'));
  const tab = el('div', 'kj-tab');
  tab.append(img(IMG.kotlin, '', ''), 'Main.kt');
  const ln = el('div', 'kj-ln');
  ln.append(el('small', '', 'Ln'), String(line));
  top.append(mark, tab, el('div', 'kj-spacer'), ln);
  root.append(top);
  host.append(root);
  return root;
}

export interface Screen { close(): void }

// ---- entry ----

export interface StartView {
  nick: string;
  /** This phone answered a revive call: the nickname of the player who waits. */
  reviveFor: string | null;
  /** Saves a new nickname (POST /api/player); without it the name cannot be edited. */
  rename?: (nick: string) => Promise<'saved' | 'invalid' | 'failed'>;
}

type Part = readonly [cls: string, text: string];

function codeRow(n: number, parts: readonly Part[], mark = '', cls = ''): HTMLDivElement {
  const row = el('div', `kj-row ${cls}`.trim());
  const code = el('span', '');
  for (const [c, text] of parts) code.append(c ? el('span', c, text) : text);
  row.append(el('span', 'n', String(n)), el('span', 'm', mark), code);
  return row;
}

/** Shown under `val player` while the name is edited (Luka, 2026-12-06: change the nickname in the code). */
export const NICK_HINTS = {
  idle: '// tap the name to change it',
  saving: '// saving…',
  saved: '// saved',
  invalid: '// 1–16 letters, digits, space, - or _',
  failed: '// no connection, try again',
} as const;

/** `val player = "…"`: the string is an input, saved on Enter or when the field loses focus. */
export function nickRow(n: number, view: StartView): { row: HTMLDivElement; hint: HTMLDivElement } {
  const row = el('div', 'kj-row');
  const code = el('span', '');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'kj-nick';
  input.value = view.nick;
  input.maxLength = 16;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('aria-label', 'Nickname');
  input.dataset.role = 'nick';
  code.append(el('span', 'kw', 'val'), ' player = ', el('span', 'str', '"'), input, el('span', 'str', '"'));
  row.append(el('span', 'n', String(n)), el('span', 'm', ''), code);
  const hint = codeRow(n + 1, [['cmt', view.rename ? NICK_HINTS.idle : '']]);
  hint.dataset.role = 'nick-hint';
  const say = (text: string): void => {
    hint.lastElementChild!.replaceChildren(el('span', 'cmt', text));
  };
  if (!view.rename) {
    input.readOnly = true;
    return { row, hint };
  }
  const rename = view.rename;
  let current = view.nick;
  let busy = false;
  const save = async (): Promise<void> => {
    const next = input.value.trim();
    if (busy || next === current) {
      input.value = current;
      return;
    }
    busy = true;
    input.disabled = true;
    say(NICK_HINTS.saving);
    const outcome = await rename(next).catch(() => 'failed' as const);
    busy = false;
    input.disabled = false;
    if (outcome === 'saved') current = next;
    else input.value = current;
    say(NICK_HINTS[outcome]);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      input.value = current;
      input.blur();
    }
  });
  input.addEventListener('blur', () => void save());
  return { row, hint };
}

/** The entry screen. `start` runs once, on PLAY. */
export function showStart(host: HTMLElement, view: StartView, start: () => void): Screen {
  const root = ideWindow(host, 10);
  root.dataset.screen = 'start';

  const code = el('div', 'kj-code');
  const nick = nickRow(9, view);
  code.append(
    codeRow(1, []), codeRow(2, []), codeRow(3, []), codeRow(4, []),
    // A short how-to (Luka, 2026-12-06, from the first players): steering, gates, the bulb, AIR, the name.
    codeRow(5, [['cmt', '// drag to steer, fly through gates']]),
    codeRow(6, [['cmt', '// that fixes the bug']]),
    codeRow(7, [['cmt', '// the bulb marks the right gate']]),
    codeRow(8, [['cmt', '// AIR lit? tap it for agent stairs']]),
    nick.row, nick.hint,
    codeRow(11, [['kw', 'fun'], ['', ' '], ['fn', 'main'], ['', '() = kodee.'], ['fn', 'jump'], ['', '()']], '▶', 'caret'),
  );
  const title = el('h1', 'kj-title');
  title.append('Kodee', el('br', ''), 'Jump');
  code.append(title);

  const hero = el('div', 'kj-hero');
  hero.append(img(IMG.greeting, '', 'Kodee'));

  const play = el('button', 'kj-btn run kj-play');
  play.type = 'button';
  play.dataset.act = 'play';
  const big = el('span', '');
  big.append(drawing(RUN), 'PLAY');
  play.append(big, el('small', '', "Run 'Kodee Jump'"));

  const credit = el('div', 'kj-credit');
  const plate = el('span', 'kj-plate');
  plate.append(img(IMG.logo, '', 'JetBrains'));
  credit.append(plate, el('span', '', 'Kodee by JetBrains s.r.o. · CC BY 4.0'));

  root.append(code, hero);
  if (view.reviveFor !== null) {
    const mission = el('div', 'kj-mission');
    mission.dataset.role = 'mission';
    mission.append(drawing(BULB), el('span', '', `Play 15 s to revive ${view.reviveFor}`));
    root.append(mission);
  }
  root.append(play, credit);

  let started = false;
  onTap(play, 0, () => {
    if (started) return;
    started = true;
    play.classList.add('busy');
    start();
  });
  return { close: () => root.remove() };
}

// ---- end of round ----

export interface EndView {
  /** The line Kodee reached. */
  height: number;
  /** false when the run stopped at a limit instead of a fall. */
  fell: boolean;
  /** The pair to talk about, or null when no gate was passed. */
  lesson: Lesson | null;
}

export interface EndActions {
  /** PLAY AGAIN; runs once. */
  again: () => void;
  /** "Enter booth code"; there only while the answer says needs_bank. */
  booth: (response: RunResponse) => void;
}

export interface EndScreen extends Screen {
  setState(s: RunState): void;
  /** The booth code was taken: the place on the hour's table. */
  setBanked(onTable: boolean): void;
}

function lessonPanel(lesson: Lesson): HTMLElement[] {
  const win = el('div', 'kj-win');
  win.dataset.role = 'lesson';
  const bar = el('div', 'bar');
  bar.append('Problems', el('span', lesson.misses > 0 ? 'count' : 'count none', String(lesson.misses)));
  if (lesson.picked === null) bar.append(el('span', 'note', 'the closest call'));

  const body = el('div', 'body');
  const enemy = el('div', 'kj-enemy');
  const bug = el('span', 'kj-bug');
  bug.append(drawing(enemySvg(lesson.enemy.icon)));
  enemy.append(bug, el('span', 'kj-label', lesson.enemy.label));
  body.append(enemy);

  if (lesson.picked !== null) {
    const bad = el('div', 'kj-r bad');
    const text = el('div', '');
    const picked = el('div', '');
    picked.append('You picked ', el('code', '', lesson.picked.chip));
    text.append(picked, el('div', 'kj-why', lesson.picked.why));
    bad.append(drawing(CROSS), text);
    body.append(bad);
  }

  const fix = el('div', 'kj-r fix');
  const fixText = el('div', '');
  fixText.append('Fix: ', el('code', '', lesson.right));
  if (lesson.fixed !== '') fixText.append(el('span', 'kj-fixed', lesson.fixed));
  fix.append(el('span', 'kj-plus', '+'), fixText);
  body.append(fix);
  win.append(bar, body);

  if (lesson.ask === '') return [win];
  return [win, el('div', 'kj-todo', '// TODO ask at the booth:'), el('div', 'kj-q', lesson.ask)];
}

/** The end-of-round screen. The run is already with the network; `first` is its first state. */
export function showEnd(host: HTMLElement, view: EndView, first: RunState, actions: EndActions): EndScreen {
  const root = ideWindow(host, view.height);
  root.dataset.screen = 'end';
  const wrap = el('div', 'kj-wrap');
  const scroll = el('div', 'kj-scroll');

  const head = el('div', 'kj-head');
  const where = el('div', '');
  where.append(el('div', 'kj-fell', view.fell ? 'Fell at' : 'Reached'), el('div', 'kj-line', `line ${view.height}`));
  head.append(where, img(view.fell ? IMG.sad : IMG.excited, 'kj-kodee', view.fell ? 'Kodee, sad' : 'Kodee, excited'));

  const state = el('div', 'kj-state');
  state.dataset.role = 'state';
  const next = el('div', 'kj-next');
  scroll.append(head, state, next);
  if (view.lesson !== null) scroll.append(...lessonPanel(view.lesson));

  // The booth code, big, when the server asks for it (Luka, 2026-12-06: it was
  // too small and the rest drew the eye): a call above the buttons, a big
  // button, and PLAY AGAIN steps back while it shows.
  const call = el('div', 'kj-booth-call');
  call.dataset.role = 'booth-call';
  call.hidden = true;
  call.append(
    el('div', 't', 'Get on the table: enter the booth code'),
    el('div', 's', 'Walk to the JetBrains booth and type the 3 digits on its screen. Without it this score is not on the hour\'s table.'),
  );
  const buttons = el('div', 'kj-btns');
  const booth = el('button', 'kj-btn booth', 'ENTER BOOTH CODE');
  booth.type = 'button';
  booth.dataset.act = 'booth';
  booth.hidden = true;
  const again = el('button', 'kj-btn run');
  again.type = 'button';
  again.dataset.act = 'again';
  again.append(drawing(RUN), 'PLAY AGAIN');
  buttons.append(call, booth, again);
  wrap.append(scroll, buttons);
  root.append(wrap);

  let accepted: RunResponse | null = null;
  let banked = false;
  const lines = (kind: 'ok' | 'wait' | 'warn' | 'bad', icon: string, texts: readonly string[]): void => {
    state.className = `kj-state ${kind}`;
    state.replaceChildren(drawing(icon), el('span', '', texts[0] ?? ''));
    next.textContent = texts.slice(1).join(' ');
  };
  const setState = (s: RunState): void => {
    if (banked) return; // the booth's answer is newer than any state of the run
    const texts = runStateLines(s);
    if (s.kind === 'accepted') {
      accepted = s.response;
      lines('ok', CHECK, s.response.why === 'needs_bank' ? [`${texts[0]} · not on the table yet`, ...texts.slice(1)] : texts);
    } else if (s.kind === 'rejected') {
      lines('bad', CROSS, texts);
    } else if (s.kind === 'memory') {
      lines('warn', WARNING, texts);
    } else {
      lines('wait', SENDING, texts);
    }
    booth.hidden = !(s.kind === 'accepted' && s.response.why === 'needs_bank');
    call.hidden = booth.hidden;
    again.classList.toggle('quiet', !booth.hidden);
  };
  setState(first);

  let leaving = false;
  onTap(again, END_TAP_GUARD_MS, () => {
    if (leaving) return;
    leaving = true;
    again.classList.add('busy');
    actions.again();
  });
  onTap(booth, END_TAP_GUARD_MS, () => {
    if (!leaving && accepted !== null && !booth.hidden) actions.booth(accepted);
  });

  return {
    close: () => root.remove(),
    setState,
    setBanked: (onTable) => {
      banked = true;
      booth.hidden = true;
      call.hidden = true;
      again.classList.remove('quiet');
      lines('ok', CHECK, bankedLines(accepted?.height ?? view.height, onTable));
    },
  };
}

// ---- message and note ----

/** A message that takes the whole screen; a tap anywhere runs `tap`. */
export function showMessage(host: HTMLElement, text: string, tap?: () => void): Screen {
  ensureStyle();
  const root = el('div', 'kj');
  root.dataset.screen = 'message';
  root.append(el('div', 'kj-msg', text));
  host.append(root);
  if (tap) onTap(root, 0, tap);
  return { close: () => root.remove() };
}

/** A short note over whatever is on the screen; it goes away by itself and takes no taps. */
export function showToast(host: HTMLElement, text: string): void {
  ensureStyle();
  const note = el('div', 'kj-toast', text);
  host.append(note);
  setTimeout(() => note.remove(), TOAST_MS);
}
