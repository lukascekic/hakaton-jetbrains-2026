// The look of the phone screens outside the game: an IDE window (dizajn,
// section 3). Values are copied from design/tokens.css and the sketches in
// design/ekrani-igra.html and design/ekrani-telefon.html; pictures and fonts
// are used from design/ in place, not copied.
//
// Everything is under the class "kj", so it cannot touch the game's canvas or
// the hall's screens.

/** Pictures from design/brand. new URL(..., import.meta.url) lets the build copy them with a hashed name. */
export const IMG = {
  logo: new URL('../../../design/brand/jetbrains.svg', import.meta.url).href,
  kotlin: new URL('../../../design/brand/Kotlin_icon.svg', import.meta.url).href,
  greeting: new URL('../../../design/brand/kodee/kodee-greeting.svg', import.meta.url).href,
  sad: new URL('../../../design/brand/kodee/kodee-sad.png', import.meta.url).href,
  excited: new URL('../../../design/brand/kodee/kodee-excited.png', import.meta.url).href,
} as const;

const MONO_400 = new URL('../../../design/fonts/JetBrainsMono-Regular.woff2', import.meta.url).href;
const MONO_700 = new URL('../../../design/fonts/JetBrainsMono-Bold.woff2', import.meta.url).href;

// font-display: swap, so the first screen never waits for a font.
const CSS = `
@font-face { font-family: "JetBrains Mono"; src: url("${MONO_400}") format("woff2"); font-weight: 400; font-display: swap; }
@font-face { font-family: "JetBrains Mono"; src: url("${MONO_700}") format("woff2"); font-weight: 700; font-display: swap; }

.kj {
  --editor: #1e1f22; --chrome: #2b2d30; --panel: #26282e; --line: #393b40; --line-strong: #4a4d54;
  --text: #dfe1e5; --code: #bcbec4; --dim: #868a91; --gutter-text: #5a5e66;
  --kw: #cf8e6d; --str: #6aab73; --fn: #56a8f5; --cmt: #7a7e85; --todo: #a8c023;
  --error: #f75464; --ok: #5fad65; --warn: #f2c55c; --link: #3574f0;
  --jb-gradient: linear-gradient(45deg, #ff9419 0%, #ff021d 43%, #e600ff 99%);
  --mono: "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
  --ui: Inter, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
  position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; overflow: hidden;
  background: var(--editor); color: var(--text); font: 400 15px/1.3 var(--ui);
  /* JetBrains Mono joins "?.", "!!" and "=>" into ligatures; chips must show the literal characters. */
  font-variant-ligatures: none; -webkit-font-smoothing: antialiased;
  user-select: none; -webkit-user-select: none; touch-action: none; -webkit-tap-highlight-color: transparent;
}
.kj *, .kj *::before, .kj *::after { box-sizing: border-box; }
.kj svg { display: block; }

/* IDE top bar: logo mark, file tab, caret position. 44 px. */
.kj-top { flex: none; height: 44px; display: flex; align-items: center; gap: 10px; padding: 0 10px; background: var(--chrome); border-bottom: 1px solid var(--line); }
/* The whole logo file is loaded; the 26 px frame shows only its mark. */
.kj-mark { width: 26px; height: 26px; overflow: hidden; flex: none; }
.kj-mark img { height: 26px; display: block; }
.kj-tab { align-self: stretch; display: flex; align-items: center; gap: 6px; padding: 0 4px; font-size: 13px; border-bottom: 2px solid var(--link); margin-bottom: -1px; }
.kj-tab img { width: 14px; height: 14px; }
.kj-spacer { flex: 1; }
.kj-ln { font: 700 15px/1 var(--mono); }
.kj-ln small { font-weight: 400; font-size: 13px; color: var(--dim); margin-right: 4px; }

/* Buttons. The default is the IDE's secondary button; "run" is the green Run. */
.kj-btn {
  appearance: none; -webkit-appearance: none; margin: 0; width: 100%; cursor: pointer;
  display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 56px; padding: 0 18px;
  border: 1px solid var(--line-strong); border-radius: 8px; background: var(--chrome); color: var(--text);
  font: 600 16px/1.15 var(--ui); transition: transform 90ms ease-out, opacity 90ms ease-out;
}
.kj-btn.run { border-color: var(--ok); background: var(--ok); color: #10200f; font-weight: 800; font-size: 22px; letter-spacing: 0.04em; }
.kj-btn svg { width: 20px; height: 20px; flex: none; }
.kj-btn.busy { opacity: 0.6; transform: scale(0.98); }
.kj-btn[hidden] { display: none; }

/* ---- entry: the file with the how-to as comments, Run as PLAY ---- */
.kj-code { position: relative; flex: none; }
.kj-row { display: flex; height: 27px; align-items: center; font: 400 14px/1 var(--mono); color: var(--code); white-space: pre; }
.kj-row .n { width: 30px; flex: none; text-align: right; padding-right: 6px; font-size: 10px; color: var(--gutter-text); }
.kj-row .m { width: 16px; flex: none; color: var(--ok); font-size: 12px; text-align: center; }
.kj-row.caret { background: var(--panel); }
.kj-row .kw { color: var(--kw); } .kj-row .str { color: var(--str); } .kj-row .fn { color: var(--fn); } .kj-row .cmt { color: var(--cmt); }
/* The nickname in val player = "…": a text field that looks like the string (16 px, so iOS does not zoom). */
.kj-nick { font: 400 16px/1 var(--mono); color: var(--str); background: transparent; border: 0; border-bottom: 1px dashed var(--str); padding: 0; margin: 0; width: 17ch; outline: none; caret-color: var(--str); -webkit-user-select: text; user-select: text; touch-action: manipulation; }
.kj-nick:focus { border-bottom-style: solid; background: var(--panel); }
.kj-nick:disabled { opacity: 0.6; }
.kj-title {
  position: absolute; left: 46px; top: 18px; margin: 0; font: 700 40px/0.95 var(--mono); letter-spacing: -0.02em;
  background: var(--jb-gradient); -webkit-background-clip: text; background-clip: text; color: transparent;
}
.kj-hero { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: flex-end; padding: 4px 22px; }
.kj-hero img { display: block; height: 100%; max-height: 216px; width: auto; max-width: 100%; object-fit: contain; }
.kj-mission {
  flex: none; margin: 0 16px 10px; padding: 9px 10px; display: flex; align-items: center; justify-content: center; gap: 8px;
  border: 1px solid var(--warn); border-radius: 8px; background: rgba(242, 197, 92, 0.10); color: var(--warn); font: 700 15px/1.25 var(--ui); text-align: center;
}
.kj-mission svg { width: 16px; height: 16px; flex: none; }
.kj-play { flex: none; width: auto; margin: 0 16px 16px; height: 72px; flex-direction: column; gap: 4px; }
.kj-play.kj-btn.run { font-size: 26px; }
.kj-play span { display: flex; align-items: center; gap: 12px; }
.kj-play small { font: 400 13px/1 var(--mono); letter-spacing: 0; opacity: 0.8; }
.kj-credit {
  flex: none; min-height: 44px; padding: 0 12px; padding-bottom: env(safe-area-inset-bottom); display: flex; align-items: center; gap: 10px;
  background: var(--chrome); border-top: 1px solid var(--line); font-size: 13px; color: var(--dim);
}
/* The full JetBrains logo has black letters, so it always sits on a white plate. */
.kj-plate { padding: 5px 7px; border-radius: 5px; background: #fff; flex: none; }
.kj-plate img { height: 18px; display: block; }

/* ---- end of round: the finished run with its Problems list ---- */
.kj-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 10px 16px 12px; padding-bottom: calc(12px + env(safe-area-inset-bottom)); }
.kj-scroll { flex: 1; min-height: 0; overflow-y: auto; touch-action: pan-y; }
.kj-head { display: flex; align-items: flex-end; justify-content: space-between; }
.kj-fell { font-size: 13px; line-height: 1.2; color: var(--dim); }
.kj-line { font: 700 46px/1.05 var(--mono); letter-spacing: -0.02em; background: var(--jb-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
.kj-kodee { width: 56px; height: 56px; flex: none; margin-bottom: 4px; transform: rotate(5deg); }
.kj-state { margin-top: 6px; display: flex; align-items: center; gap: 7px; font: 600 15px/1.2 var(--ui); }
.kj-state svg { width: 18px; height: 18px; flex: none; }
.kj-state.ok { color: var(--ok); } .kj-state.wait { color: var(--text); } .kj-state.warn { color: var(--warn); } .kj-state.bad { color: var(--error); }
.kj-next { margin-top: 3px; min-height: 17px; font-size: 13px; line-height: 1.3; }
.kj-win { margin-top: 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); overflow: hidden; }
.kj-win .bar { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 10px; background: var(--chrome); border-bottom: 1px solid var(--line); font: 600 13px/1 var(--ui); letter-spacing: 0.02em; }
.kj-win .count { padding: 2px 7px 1px; border-radius: 9px; background: var(--error); color: #1e1f22; font: 700 13px/1 var(--mono); }
.kj-win .count.none { background: var(--ok); }
.kj-win .note { font-weight: 400; color: var(--dim); }
.kj-win .body { padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.kj-enemy { display: flex; align-items: center; gap: 9px; }
.kj-bug { width: 30px; height: 30px; flex: none; display: flex; align-items: center; justify-content: center; border-radius: 7px; background: #47262b; border: 1.5px solid var(--error); color: var(--error); }
.kj-bug svg { width: 20px; height: 20px; }
.kj-label { font: 700 22px/1 var(--mono); }
.kj-r { display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px; border-left: 3px solid; border-radius: 0 5px 5px 0; font-size: 15px; line-height: 1.3; }
.kj-r.bad { border-color: var(--error); background: #35222a; }
.kj-r.bad svg { width: 18px; height: 18px; flex: none; margin-top: 2px; color: var(--error); }
.kj-why { margin-top: 3px; font-size: 13px; line-height: 1.3; color: var(--code); }
.kj-r.fix { border-color: var(--ok); background: #25382a; align-items: center; }
.kj-plus { width: 18px; flex: none; text-align: center; font: 700 18px/1 var(--mono); color: var(--ok); }
.kj-fixed { margin-left: 8px; font: 700 16px/1.2 var(--mono); color: #b9e3bd; white-space: pre-wrap; }
.kj code { font-family: var(--mono); font-weight: 700; padding: 2px 6px 1px; border: 1px solid var(--line-strong); border-radius: 4px; background: var(--editor); color: var(--text); white-space: pre; }
.kj-todo { margin-top: 10px; font: italic 400 13px/1.3 var(--mono); color: var(--todo); }
.kj-q { margin-top: 2px; font-size: 15px; line-height: 1.3; }
.kj-btns { flex: none; margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.kj-btns .run { min-height: 64px; }
/* The booth code is the next step when the server asks for it (Luka, 2026-12-06: it was too small next to the rest). */
.kj-booth-call { margin: 12px 0 4px; padding: 12px 14px; border: 2px solid transparent; border-radius: 10px; background: linear-gradient(var(--panel), var(--panel)) padding-box, var(--jb-gradient) border-box; }
.kj-booth-call[hidden] { display: none; }
.kj-booth-call .t { font: 800 22px/1.2 var(--mono); color: #fff; }
.kj-booth-call .s { margin-top: 6px; font: 400 15px/1.35 var(--mono); color: var(--code); }
.kj-btn.booth { min-height: 68px; font-size: 22px; font-weight: 800; color: #fff; border: 0; background: var(--jb-gradient); }
.kj-btns .run.quiet { min-height: 48px; font-size: 16px; background: transparent; color: var(--ok); }

/* ---- a plain message, and a short note over the game ---- */
.kj-msg { flex: 1; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center; font-size: 18px; line-height: 1.4; }
.kj-toast {
  position: absolute; left: 16px; right: 16px; top: 56px; z-index: 30; padding: 10px 12px; pointer-events: none;
  border: 1px solid #5fad65; border-radius: 8px; background: #25382a; color: #b9e3bd;
  font: 700 15px/1.3 Inter, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; text-align: center;
}
`;

let added = false;

/** Adds the style sheet to the page once. */
export function ensureStyle(): void {
  if (added) return;
  added = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
}
