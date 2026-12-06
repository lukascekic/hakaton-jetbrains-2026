// Operator panel (ugovor, section 8; docs/dizajn.md, section 6). Admins sign
// in with Google; the server keeps the session in an HttpOnly cookie that
// every same-origin request carries by itself, so the panel holds no key and
// sends no Authorization header. Commands: SAVE SETTINGS and START NEW EVENT;
// a retry after a lost answer carries the same changeId.
import './style.css';
import {
  ADMINS_PATH, ADMINS_REMOVE_PATH, adminEmailProblem, COMMAND_TIMEOUT_MS, fetchAdmins, fetchPlayers, filterPlayers, HIDE_PATH,
  linkLabelProblem, LINKS_PATH, LINKS_REVOKE_PATH, LOGOUT_PATH, Pending, RESET_PATH, sendCommand, SETTINGS_PATH, settingsBody,
  settingsProblem, type CommandResult, type OpAdmin, type OpPlayer,
} from './command';
import { loginDenied, OLD_OP_KEY_STORAGE, OP_POLL_MS, OP_TIMEOUT_MS, opView, pollState, type LinkView, type OpState } from './logic';
import { buildPanel } from './view';

const app = document.getElementById('app')!;
const panel = buildPanel(document, app);
const doFetch = (input: string, init?: RequestInit) => fetch(input, init);

// Task 10: the panel keeps no key. One stored by an older panel is deleted.
try {
  localStorage.removeItem(OLD_OP_KEY_STORAGE);
} catch {
  // Storage blocked: there is nothing stored either.
}

// Google sent the browser back with an account that is not an admin.
if (loginDenied(location.hash)) {
  panel.notice.textContent = 'That Google account is not an admin here.';
  panel.notice.hidden = false;
  history.replaceState(null, '', location.pathname + location.search);
}

let state: OpState = { status: 'connecting', data: null };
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
let adminList: OpAdmin[] = [];
let hiding = false;
let adminBusy = false;
let linkBusy = false;

function show(): void {
  panel.render(state);
  if (state.data) {
    panel.renderLinks(opView(state.data).links, (l) => void revoke(l));
    if (!dirty || !filledOnce) {
      panel.fillForm(state.data.settings, state.data.packs);
      filledOnce = true;
    }
  }
}

/** 401 or sign-out: stop reading, hide what was shown, offer the sign-in. */
function signedOut(): void {
  clearTimeout(timer);
  playerList = [];
  adminList = [];
  generation++;
  state = { status: 'signedout', data: null };
  dirty = false;
  filledOnce = false;
  show();
  panel.signIn.focus();
}

async function refresh(): Promise<void> {
  clearTimeout(timer);
  const mine = ++generation;
  show();
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), OP_TIMEOUT_MS);
  // One time limit covers every read, so a stalled one cannot stop the panel (review 07, R2).
  let next: OpState;
  let players: Awaited<ReturnType<typeof fetchPlayers>> = null;
  let admins: Awaited<ReturnType<typeof fetchAdmins>> = null;
  try {
    next = await pollState(doFetch, state, abort.signal);
    if (mine === generation && next.status === 'ok') {
      [players, admins] = await Promise.all([fetchPlayers(doFetch, abort.signal), fetchAdmins(doFetch, abort.signal)]);
    }
  } finally {
    clearTimeout(stop);
  }
  if (mine !== generation) return; // a newer read took over
  if (next.status === 'signedout' || players === 'unauthorized' || admins === 'unauthorized') return signedOut();
  noteEpoch(next);
  state = next;
  show();
  if (players) {
    playerList = players;
    showPlayers();
  }
  if (admins) {
    adminList = admins;
    showAdmins();
  }
  timer = setTimeout(() => void refresh(), OP_POLL_MS);
}

for (const el of [panel.eventName, panel.prizes, panel.pack, panel.revive, panel.bank, ...panel.diffs]) {
  el.addEventListener('input', () => (dirty = true));
  el.addEventListener('change', () => (dirty = true));
}

async function run(method: 'PUT' | 'POST', path: string, body: unknown): Promise<CommandResult> {
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), COMMAND_TIMEOUT_MS);
  const result = await sendCommand(doFetch, method, path, body, abort.signal);
  clearTimeout(stop);
  return result;
}

// Sign out: the server ends the session and clears the cookie.
panel.signOut.addEventListener('click', async () => {
  if (panel.signOut.disabled) return;
  panel.signOut.disabled = true;
  panel.accountMsg.textContent = 'Signing out…';
  const result = await run('POST', LOGOUT_PATH, {});
  panel.signOut.disabled = false;
  if (result.kind === 'retry') {
    panel.accountMsg.textContent = 'No answer from the server. Press Sign out again.';
    return;
  }
  if (result.kind === 'rejected') {
    panel.accountMsg.textContent = `Not signed out: ${result.error}.`;
    return;
  }
  panel.accountMsg.textContent = '';
  signedOut();
});

// The link leaves the page; an old "not an admin" note should not wait for it.
panel.signIn.addEventListener('click', () => {
  panel.notice.hidden = true;
});

async function save(): Promise<void> {
  if (!state.data || panel.save.disabled) return;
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
  if (result.kind === 'unauthorized') return signedOut();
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
  if (!state.data || panel.confirm.disabled) return;
  const body = { changeId: resetPending.idFor(RESET_PATH, {}) };
  panel.confirm.disabled = true;
  panel.cancel.disabled = true;
  panel.resetMsg.textContent = 'Starting a new event…';
  const result = await run('POST', RESET_PATH, body);
  panel.confirm.disabled = false;
  panel.cancel.disabled = false;
  if (result.kind === 'unauthorized') return signedOut();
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
  if (!state.data || hiding) return;
  hiding = true;
  const what = { playerId: p.playerId, hidden };
  const body = { changeId: hidePending.idFor(HIDE_PATH, what), ...what };
  panel.playersMsg.textContent = hidden ? `Hiding ${p.nick}…` : `Showing ${p.nick} again…`;
  const result = await run('POST', HIDE_PATH, body);
  hiding = false;
  if (result.kind === 'unauthorized') return signedOut();
  if (result.kind === 'retry') {
    panel.playersMsg.textContent = 'No answer from the server. Press the button again; it sends the same change.';
    return;
  }
  hidePending.done();
  panel.playersMsg.textContent = result.kind === 'ok' ? (hidden ? `${p.nick} is hidden.` : `${p.nick} is shown again.`) : `Not changed: ${result.error}.`;
  void refresh();
}

panel.search.addEventListener('input', showPlayers);

// ---- admins ----

function showAdmins(): void {
  panel.renderAdmins(adminList, (a) => void removeAdmin(a));
}

async function addAdmin(): Promise<void> {
  if (!state.data || adminBusy) return;
  const email = panel.adminEmail.value.trim();
  const problem = adminEmailProblem(email);
  if (problem) {
    panel.adminsMsg.textContent = problem;
    return;
  }
  adminBusy = true;
  panel.addAdmin.disabled = true;
  panel.adminsMsg.textContent = `Adding ${email}…`;
  const result = await run('POST', ADMINS_PATH, { email });
  adminBusy = false;
  panel.addAdmin.disabled = false;
  if (result.kind === 'unauthorized') return signedOut();
  if (result.kind === 'retry') {
    panel.adminsMsg.textContent = 'No answer from the server. Press Add again.';
    return;
  }
  if (result.kind === 'rejected') {
    panel.adminsMsg.textContent = result.error === 'invalid' ? 'Not added: that is not a valid email address.' : `Not added: ${result.error}.`;
    return;
  }
  panel.adminEmail.value = '';
  panel.adminsMsg.textContent = `${email} can sign in now.`;
  void refresh();
}

async function removeAdmin(a: OpAdmin): Promise<void> {
  if (!state.data || adminBusy || a.owner) return;
  adminBusy = true;
  panel.adminsMsg.textContent = `Removing ${a.email}…`;
  const result = await run('POST', ADMINS_REMOVE_PATH, { email: a.email });
  adminBusy = false;
  if (result.kind === 'unauthorized') return signedOut();
  if (result.kind === 'retry') {
    panel.adminsMsg.textContent = 'No answer from the server. Press Remove again.';
    return;
  }
  if (result.kind === 'rejected') {
    panel.adminsMsg.textContent = result.status === 409 ? 'The owner cannot be removed.'
      : result.status === 404 ? `${a.email} is not an admin any more.` : `Not removed: ${result.error}.`;
  } else {
    panel.adminsMsg.textContent = `${a.email} is removed.`;
  }
  void refresh();
}

panel.adminForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void addAdmin();
});
panel.addAdmin.addEventListener('click', () => void addAdmin());

// ---- iPad links ----

async function newLink(): Promise<void> {
  if (!state.data || linkBusy) return;
  const label = panel.linkLabel.value.trim();
  const problem = linkLabelProblem(label);
  if (problem) {
    panel.linksMsg.textContent = problem;
    return;
  }
  linkBusy = true;
  panel.newLink.disabled = true;
  panel.linksMsg.textContent = 'Creating the link…';
  const result = await run('POST', LINKS_PATH, { label });
  linkBusy = false;
  panel.newLink.disabled = false;
  if (result.kind === 'unauthorized') return signedOut();
  if (result.kind === 'retry') {
    // No changeId here: a second press could make a second link, so look first.
    panel.linksMsg.textContent = 'No answer from the server. Check the list before pressing New link again.';
    void refresh();
    return;
  }
  if (result.kind === 'rejected') {
    panel.linksMsg.textContent = `Not created: ${result.error}.`;
    return;
  }
  panel.linkLabel.value = '';
  panel.linksMsg.textContent = `Link "${label}" created. Open it once on that iPad.`;
  void refresh();
}

async function revoke(l: LinkView): Promise<void> {
  if (!state.data || linkBusy) return;
  linkBusy = true;
  panel.linksMsg.textContent = `Revoking "${l.label}"…`;
  const result = await run('POST', LINKS_REVOKE_PATH, { id: l.id });
  linkBusy = false;
  if (result.kind === 'unauthorized') return signedOut();
  if (result.kind === 'retry') {
    panel.linksMsg.textContent = 'No answer from the server. Press Revoke again.';
    return;
  }
  panel.linksMsg.textContent = result.kind === 'ok' ? `Link "${l.label}" is revoked.`
    : result.status === 404 ? `Link "${l.label}" was already revoked.` : `Not revoked: ${result.error}.`;
  void refresh();
}

panel.linkForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void newLink();
});
panel.newLink.addEventListener('click', () => void newLink());

void refresh();
