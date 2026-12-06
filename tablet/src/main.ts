// iPad page (ugovor, section 7): key from #k=, one read per second, table
// and record, a "no connection" mark, never empty. Logic is in logic.ts.
import { chooseKey, DISPLAY_KEY_STORAGE, poll, POLL_MS, TABLET_TIMEOUT_MS, type TabletState } from './logic';
import { renderTablet } from './view';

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

function takeKeyFromAddress(): void {
  const choice = chooseKey(location.hash, loadStored());
  key = choice.key;
  if (choice.store && choice.key) store(choice.key);
  if (choice.clearHash) history.replaceState(null, '', location.pathname + location.search);
}

takeKeyFromAddress();
window.addEventListener('hashchange', takeKeyFromAddress);

let state: TabletState = { status: 'connecting', snapshot: null };
renderTablet(document, app, state);

async function loop(): Promise<void> {
  const started = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TABLET_TIMEOUT_MS);
  state = await poll((input, init) => fetch(input, init), key, state, abort.signal);
  clearTimeout(timer);
  renderTablet(document, app, state);
  setTimeout(() => void loop(), Math.max(0, POLL_MS - (Date.now() - started)));
}

void loop();
