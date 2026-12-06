// Operator panel (ugovor, section 8; docs/dizajn.md, section 6). The key is
// kept in localStorage and sent only in the Authorization header, never in
// the address. Commands: SAVE SETTINGS and START NEW EVENT; a retry after a
// lost answer carries the same changeId.
import './style.css';
import { fetchPlayers, filterPlayers, HIDE_PATH, Pending, RESET_PATH, sendCommand, SETTINGS_PATH, settingsBody, settingsProblem, COMMAND_TIMEOUT_MS, type CommandResult, type OpPlayer } from './command';
import { OP_KEY_STORAGE, OP_POLL_MS, OP_TIMEOUT_MS, pollState, type OpState } from './logic';
import { buildPanel } from './view';

const app = document.getElementById('app')!;
const panel = buildPanel(document, app);
const doFetch = (input: string, init?: RequestInit) => fetch(input, init);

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

let key = loadStored();
let state: OpState = { status: key ? 'connecting' : 'nokey', data: null };
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The operator is editing the settings: reads do not overwrite the form. */
let dirty = false;
let filledOnce = false;
const settingsPending = new Pending();
const resetPending = new Pending();
const hidePending = new Pending();
/** A reset whose answer was lost: the next state read tells whether it went through. */
let resetUnsure = false;
let lastEpoch: number | null = null;

/**
 * A new epoch means a reset went through, so a pending reset is done and its
 * changeId must not be sent again; otherwise a later START NEW EVENT would
 * replay the old one and start nothing (review 07, R4).
 */
function noteEpoch(next: OpState): void {
  if (next.status !== 'ok' || !next.data) return;
  const epoch = next.data.server.epoch;
  if (lastEpoch !== null && epoch > lastEpoch) {
    resetPending.done();
    if (resetUnsure) {
      resetUnsure = false;
      panel.confirmRow.hidden = true;
      panel.reset.hidden = false;
      panel.resetMsg.textContent = `New event started (event ${epoch}).`;
    }
  }
  lastEpoch = epoch;
}
let playerList: OpPlayer[] = [];
let hiding = false;

function show(): void {
  panel.render(state);
  if (state.data && (!dirty || !filledOnce)) {
    panel.fillForm(state.data.settings, state.data.packs);
    filledOnce = true;
  }
}

/** 401: stop reading, hide what was shown, and ask for the key again. */
function lostKey(): void {
  clearTimeout(timer);
  playerList = [];
  generation++;
  state = { status: 'unauthorized', data: null };
  filledOnce = false;
  show();
  panel.keyInput.focus();
}

async function refresh(): Promise<void> {
  clearTimeout(timer);
  const mine = ++generation;
  show();
  if (!key) return;
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), OP_TIMEOUT_MS);
  // One time limit covers both reads, so a stalled second read cannot stop the panel (review 07, R2).
  let next: OpState;
  let list: Awaited<ReturnType<typeof fetchPlayers>> = null;
  try {
    next = await pollState(doFetch, key, state, abort.signal);
    if (mine === generation && next.status === 'ok') list = await fetchPlayers(doFetch, key, abort.signal);
  } finally {
    clearTimeout(stop);
  }
  if (mine !== generation) return; // a new key or a newer read took over
  if (next.status === 'unauthorized' || list === 'unauthorized') return lostKey();
  noteEpoch(next);
  state = next;
  show();
  if (list) {
    playerList = list;
    showPlayers();
  }
  timer = setTimeout(() => void refresh(), OP_POLL_MS);
}

function useKey(value: string | null): void {
  key = value;
  playerList = [];
  store(key);
  state = { status: key ? 'connecting' : 'nokey', data: null };
  dirty = false;
  filledOnce = false;
  void refresh();
}

panel.keyForm.addEventListener('submit', (e) => {
  e.preventDefault();
  useKey(panel.keyInput.value.trim() || null);
});
panel.connect.addEventListener('click', () => useKey(panel.keyInput.value.trim() || null));
panel.lock.addEventListener('click', () => {
  panel.keyInput.value = '';
  useKey(null);
});

for (const el of [panel.eventName, panel.prizes, panel.pack, panel.revive, panel.bank, ...panel.diffs]) {
  el.addEventListener('input', () => (dirty = true));
  el.addEventListener('change', () => (dirty = true));
}

async function run(method: 'PUT' | 'POST', path: string, body: unknown): Promise<CommandResult> {
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), COMMAND_TIMEOUT_MS);
  const result = await sendCommand(doFetch, key ?? '', method, path, body, abort.signal);
  clearTimeout(stop);
  return result;
}

async function save(): Promise<void> {
  if (!key || panel.save.disabled) return;
  const form = panel.readForm();
  const problem = settingsProblem(form);
  if (problem) {
    panel.saveMsg.textContent = problem;
    return;
  }
  const settings = settingsBody(form, '').settings;
  const body = settingsBody(form, settingsPending.idFor(SETTINGS_PATH, settings));
  panel.save.disabled = true;
  panel.saveMsg.textContent = 'Saving…';
  const result = await run('PUT', SETTINGS_PATH, body);
  panel.save.disabled = false;
  if (result.kind === 'unauthorized') return lostKey();
  if (result.kind === 'retry') {
    panel.saveMsg.textContent = 'No answer from the server. Press SAVE SETTINGS again; it sends the same change.';
    return;
  }
  settingsPending.done();
  if (result.kind === 'rejected') {
    panel.saveMsg.textContent = result.error === 'unknown_pack' ? 'Not saved: the server does not know that content pack.' : `Not saved: ${result.error}.`;
    return;
  }
  panel.saveMsg.textContent = 'Saved.';
  // The server may turn a switch off (task 06): show what it accepted at once (review 07, R7).
  const accepted = typeof result.body === 'object' && result.body !== null ? (result.body as { settings?: unknown }).settings : undefined;
  if (state.data && accepted && typeof accepted === 'object') {
    state = { ...state, data: { ...state.data, settings: { ...state.data.settings, ...(accepted as typeof state.data.settings) } } };
    panel.fillForm(state.data!.settings, state.data!.packs);
  }
  dirty = false;
  filledOnce = false;
  void refresh();
}

panel.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void save();
});
panel.save.addEventListener('click', () => void save());

// START NEW EVENT asks first; Cancel sits where the first click was, Confirm apart from it.
panel.reset.addEventListener('click', () => {
  panel.reset.hidden = true;
  panel.confirmRow.hidden = false;
  panel.resetMsg.textContent = '';
});
panel.cancel.addEventListener('click', () => {
  panel.confirmRow.hidden = true;
  panel.reset.hidden = false;
});
panel.confirm.addEventListener('click', async () => {
  if (!key || panel.confirm.disabled) return;
  const body = { changeId: resetPending.idFor(RESET_PATH, {}) };
  panel.confirm.disabled = true;
  panel.cancel.disabled = true;
  panel.resetMsg.textContent = 'Starting a new event…';
  const result = await run('POST', RESET_PATH, body);
  panel.confirm.disabled = false;
  panel.cancel.disabled = false;
  if (result.kind === 'unauthorized') return lostKey();
  if (result.kind === 'retry') {
    resetUnsure = true;
    panel.resetMsg.textContent = 'No answer from the server. Press Confirm reset again; it will not start a second new event.';
    return;
  }
  resetPending.done();
  resetUnsure = false;
  panel.confirmRow.hidden = true;
  panel.reset.hidden = false;
  if (result.kind === 'rejected') {
    panel.resetMsg.textContent = `Not started: ${result.error}.`;
    return;
  }
  const epoch = typeof result.body === 'object' && result.body !== null ? (result.body as Record<string, unknown>).epoch : undefined;
  panel.resetMsg.textContent = `New event started${typeof epoch === 'number' ? ` (event ${epoch})` : ''}.`;
  void refresh();
});

function showPlayers(): void {
  panel.renderPlayers(filterPlayers(playerList, panel.search.value), (p, hidden) => void hide(p, hidden));
}

async function hide(p: OpPlayer, hidden: boolean): Promise<void> {
  if (!key || hiding) return;
  hiding = true;
  const what = { playerId: p.playerId, hidden };
  const body = { changeId: hidePending.idFor(HIDE_PATH, what), ...what };
  panel.playersMsg.textContent = hidden ? `Hiding ${p.nick}…` : `Showing ${p.nick} again…`;
  const result = await run('POST', HIDE_PATH, body);
  hiding = false;
  if (result.kind === 'unauthorized') return lostKey();
  if (result.kind === 'retry') {
    panel.playersMsg.textContent = 'No answer from the server. Press the button again; it sends the same change.';
    return;
  }
  hidePending.done();
  panel.playersMsg.textContent = result.kind === 'ok' ? (hidden ? `${p.nick} is hidden.` : `${p.nick} is shown again.`) : `Not changed: ${result.error}.`;
  void refresh();
}

panel.search.addEventListener('input', showPlayers);

panel.keyInput.value = key ?? '';
void refresh();
