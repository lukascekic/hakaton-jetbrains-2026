// Operator panel, the part task 04 needs (ugovor, section 8): the operator
// key field, GET /api/op/state, the iPad page link and a few server numbers.
// The rest of the panel is task 07. The key is kept in localStorage and sent
// only in the Authorization header, never in the address.
import { OP_KEY_STORAGE, OP_POLL_MS, OP_TIMEOUT_MS, pollState, type OpState } from './logic';
import { renderOpState } from './view';

const app = document.getElementById('app')!;

function loadStored(): string | null {
  try {
    return localStorage.getItem(OP_KEY_STORAGE);
  } catch {
    return null;
  }
}

function store(key: string | null): void {
  try {
    if (key) localStorage.setItem(OP_KEY_STORAGE, key);
    else localStorage.removeItem(OP_KEY_STORAGE);
  } catch {
    // Storage blocked: the key still works until the page is closed.
  }
}

const title = document.createElement('h1');
title.textContent = 'Panel operatera';

const label = document.createElement('label');
label.textContent = 'Ključ operatera ';
const input = document.createElement('input');
input.type = 'password';
input.autocomplete = 'off';
label.append(input);

const button = document.createElement('button');
button.type = 'button';
button.textContent = 'Poveži';

const keyRow = document.createElement('p');
keyRow.append(label, ' ', button);

const out = document.createElement('div');
app.replaceChildren(title, keyRow, out);

let key = loadStored();
input.value = key ?? '';
let state: OpState = { status: key ? 'connecting' : 'nokey', data: null };
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

async function refresh(): Promise<void> {
  clearTimeout(timer);
  const mine = ++generation;
  renderOpState(document, out, state);
  if (!key) return;
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), OP_TIMEOUT_MS);
  const next = await pollState((input, init) => fetch(input, init), key, state, abort.signal);
  clearTimeout(stop);
  if (mine !== generation) return; // a new key or a newer read took over
  state = next;
  renderOpState(document, out, state);
  timer = setTimeout(() => void refresh(), OP_POLL_MS);
}

function saveKey(): void {
  key = input.value.trim() || null;
  store(key);
  state = { status: key ? 'connecting' : 'nokey', data: null };
  void refresh();
}

button.addEventListener('click', saveKey);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveKey();
});

void refresh();
