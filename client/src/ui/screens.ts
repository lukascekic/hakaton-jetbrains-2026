// Screens over the game: start (one tap starts), end of run (height and the
// sending state; one tap starts the next run), and a plain message.
import type { RunState } from '../net';
import { runStateLines } from './texts';

/** Taps this soon after the end screen appears are the thumb still steering, not a choice. */
const END_TAP_GUARD_MS = 700;

function overlay(host: HTMLElement): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = [
    'position:absolute', 'inset:0', 'display:flex', 'flex-direction:column', 'align-items:center',
    'justify-content:center', 'gap:14px', 'padding:24px', 'text-align:center', 'touch-action:none',
    'background:rgba(20,21,23,0.78)', 'color:#dfe1e5', 'font-family:system-ui,sans-serif',
    'user-select:none', '-webkit-user-select:none',
  ].join(';');
  host.append(el);
  return el;
}

function line(parent: HTMLElement, text: string, css: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.style.cssText = `margin:0;${css}`;
  p.textContent = text;
  parent.append(p);
  return p;
}

function onTap(el: HTMLElement, guardMs: number, fn: () => void): void {
  const since = performance.now();
  let done = false;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (done || performance.now() - since < guardMs) return;
    done = true;
    fn();
  });
}

export interface Screen { close(): void }

export function showStart(host: HTMLElement, start: () => void): Screen {
  const el = overlay(host);
  line(el, 'Kodee skače', 'font-size:34px;font-weight:700');
  line(el, 'Vuci palcem levo-desno u donjoj polovini ekrana.', 'font-size:16px;opacity:0.8;max-width:320px');
  line(el, 'Dodirni za start', 'font-size:22px;font-weight:600;margin-top:18px');
  onTap(el, 0, () => {
    el.remove();
    start();
  });
  return { close: () => el.remove() };
}

export interface EndScreen extends Screen { setState(s: RunState): void }

export function showEnd(host: HTMLElement, height: number, first: RunState, again: () => void): EndScreen {
  const el = overlay(host);
  line(el, 'Kraj runde', 'font-size:20px;opacity:0.8');
  line(el, `Visina: ${height}`, 'font-size:40px;font-weight:700');
  const state = document.createElement('div');
  state.style.cssText = 'min-height:64px;display:flex;flex-direction:column;gap:6px;align-items:center';
  el.append(state);
  line(el, 'Dodirni za novu rundu', 'font-size:18px;font-weight:600;margin-top:18px');
  const setState = (s: RunState): void => {
    state.replaceChildren();
    runStateLines(s).forEach((text, i) => line(state, text, i === 0 ? 'font-size:20px' : 'font-size:16px;opacity:0.85;max-width:320px'));
  };
  setState(first);
  onTap(el, END_TAP_GUARD_MS, () => {
    el.remove();
    again();
  });
  return { close: () => el.remove(), setState };
}

export function showMessage(host: HTMLElement, text: string, tap?: () => void): Screen {
  const el = overlay(host);
  line(el, text, 'font-size:18px;max-width:320px');
  if (tap) onTap(el, 0, tap);
  return { close: () => el.remove() };
}
