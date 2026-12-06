// The look of the hall's revive screen: the same IDE window as the entry and
// the end of the round (client/src/ui/style.ts gives the "kj" base and its
// colors from design/tokens.css). Only what the revive screen adds is here,
// under "kj-rv", so it cannot touch the other screens.
import { ensureStyle } from '../ui/style';

const CSS = `
.kj.kj-rv { z-index: 10; }
.kj-rv .kj-wrap { align-items: stretch; gap: 8px; }
.kj-rv-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.kj-rv-fell { margin: 0; font: 700 21px/1.25 var(--mono); color: var(--cmt); letter-spacing: -0.01em; }
.kj-rv-fell b { font-weight: 700; white-space: nowrap; background: var(--jb-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
.kj-rv-ask { margin: 0; font: 800 26px/1.15 var(--ui); color: var(--text); }
.kj-rv-how { margin: 0; font-size: 15px; line-height: 1.35; color: var(--code); }
.kj-rv-mid { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; }
.kj-rv-qr { width: min(74vw, 46vh, 320px); aspect-ratio: 1; padding: 10px; border-radius: 12px; background: #fff; display: flex; align-items: center; justify-content: center; }
.kj-rv-qr svg { width: 100%; height: 100%; }
.kj-rv-qr.empty { background: var(--panel); border: 1px dashed var(--line-strong); color: var(--dim); font: 400 15px/1.3 var(--mono); text-align: center; }
.kj-rv-time { font: 700 20px/1 var(--mono); color: var(--text); }
.kj-rv-time small { font-weight: 400; font-size: 13px; color: var(--dim); margin-right: 6px; }
.kj-rv-count { font: 700 120px/1 var(--mono); background: var(--jb-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
.kj-rv .kj-state { justify-content: center; margin-top: 0; text-align: center; }
.kj-rv-quit { flex: none; min-height: 44px; font-size: 14px; font-weight: 500; color: var(--dim); }
`;

let added = false;

/** Adds the base style and the revive screen's own once. */
export function ensureHallStyle(): void {
  ensureStyle();
  if (added) return;
  added = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
}
