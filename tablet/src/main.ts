// Booth screen (ugovor, section 7; docs/dizajn.md, section 5): key from #k=,
// one read per second, the tower and the leaderboard taking turns, never
// empty. Logic is in logic.ts, rotation.ts and tower.ts.
import './style.css';
import { CONTRACT_VERSION } from '@hakaton/contract';
import { chooseKey, DISPLAY_KEY_STORAGE, poll, POLL_MS, TABLET_TIMEOUT_MS, type TabletState } from './logic';
import { advance, newRows, start } from './rotation';
import { createBooth } from './view';

const TICK_MS = 200;
const HINT_MS = 30_000;
const RELOADED_FOR = 'game.reloadedForContract';

const app = document.getElementById('app')!;

function loadStored(): string | null {
  try {
    return localStorage.getItem(DISPLAY_KEY_STORAGE);
  } catch {
    return null;
  }
}

function store(key: string): void {
  try {
    localStorage.setItem(DISPLAY_KEY_STORAGE, key);
  } catch {
    // Storage blocked: the key still works for this visit.
  }
}

let key: string | null = null;

// First, before anything is drawn or read: take the key and clear the address.
function takeKeyFromAddress(): void {
  const choice = chooseKey(location.hash, loadStored());
  key = choice.key;
  if (choice.store && choice.key) store(choice.key);
  if (choice.clearHash) history.replaceState(null, '', location.pathname + location.search);
}

takeKeyFromAddress();
window.addEventListener('hashchange', takeKeyFromAddress);

let state: TabletState = { status: 'connecting', snapshot: null };
let rot = start(Date.now());
let receivedAt = Date.now();
const booth = createBooth(document, app);

function tick(added: string[] = []): void {
  const now = Date.now();
  rot = advance(rot, now, added);
  booth.update(state, rot, now, receivedAt);
}

tick();
setInterval(() => tick(), TICK_MS);

/** A server with a newer contract may serve a newer page: load it once. */
function reloadOnNewerContract(version: number | undefined): void {
  if (version === undefined || version <= CONTRACT_VERSION) return;
  try {
    if (sessionStorage.getItem(RELOADED_FOR) === String(version)) return;
    sessionStorage.setItem(RELOADED_FOR, String(version));
  } catch {
    return;
  }
  location.reload();
}

async function loop(): Promise<void> {
  const started = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TABLET_TIMEOUT_MS);
  const before = state.snapshot ? state.snapshot.table : null;
  const next = await poll((input, init) => fetch(input, init), key, state, abort.signal);
  clearTimeout(timer);
  let added: string[] = [];
  if (next.status === 'ok' && next.snapshot) {
    receivedAt = Date.now();
    added = newRows(before, next.snapshot.table);
  }
  state = next;
  reloadOnNewerContract(next.contract);
  tick(added);
  setTimeout(() => void loop(), Math.max(0, POLL_MS - (Date.now() - started)));
}

void loop();

// Keeping the screen on. Chrome grants the wake lock without a click; Safari
// needs one, and loses it when the window is hidden. The same click asks for
// full screen. The panel tells the operator to run `caffeinate -d` as well.
let wake: WakeLockSentinel | null = null;

async function keepAwake(): Promise<void> {
  if (wake || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => {
      wake = null;
    });
  } catch {
    // Not allowed without a click here; nothing on the screen asks for one.
  }
}

const hint = document.createElement('div');
hint.className = 's-hint';
hint.textContent = 'Click once for full screen';
app.append(hint);
setTimeout(() => {
  hint.hidden = true;
}, HINT_MS);

document.addEventListener('click', () => {
  hint.hidden = true;
  void keepAwake();
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {
      // Safari may refuse; Control-Command-F does the same from the keyboard.
    });
  }
});
document.addEventListener('visibilitychange', () => void keepAwake());
void keepAwake();
