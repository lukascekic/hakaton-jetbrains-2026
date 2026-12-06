// Operator panel (docs/dizajn.md, section 6; design/ekrani-stand.html, the
// "operater" screen). Built once; the settings form is filled from the server
// only while the operator is not editing it. Server text goes in through
// textContent only, never as markup (I8).
import type { OpStateResponse } from '@hakaton/contract';
import { EMAIL_MAX, LABEL_MAX, type OpAdmin, type OpPlayer, type Settings } from './command';
import { LOGIN_PATH, opView, statusText, type LinkView, type OpState } from './logic';

type Doc = Pick<Document, 'createElement'>;

function h<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(doc: Doc, text: string, className = 'btn'): HTMLButtonElement {
  const b = h(doc, 'button', className, text);
  b.type = 'button';
  return b;
}

function field(doc: Doc, label: string, input: HTMLElement): HTMLLabelElement {
  const wrap = h(doc, 'label', 'op-field');
  wrap.append(h(doc, 'span', undefined, label), input);
  return wrap;
}

function toggle(doc: Doc, label: string): { row: HTMLLabelElement; box: HTMLInputElement } {
  const row = h(doc, 'label', 'op-switch');
  const box = h(doc, 'input');
  box.type = 'checkbox';
  row.append(h(doc, 'span', undefined, label), box);
  return { row, box };
}

export const CHECKLIST = [
  'Press Sign in with Google and pick an admin account.',
  'Press START NEW EVENT, then Confirm reset.',
  'Pick the content pack and press SAVE SETTINGS.',
  'If iPad links is empty, type a label there and press New link.',
  'Press Open booth screen. Click the booth screen once: it goes full screen.',
  'Keep the Mac awake: in Terminal run caffeinate -d and leave that window open.',
];

export const AWAKE_NOTE =
  'Keeping the booth screen on: one click on it asks the browser to keep the screen awake. Safari forgets that when you switch windows, ' +
  'so on the Mac also run caffeinate -d in Terminal. Full screen from the keyboard: Control-Command-F.';

const DIFFICULTIES: [number, string][] = [[1, 'Easy'], [2, 'Normal'], [3, 'Hard']];

export function buildPanel(doc: Doc, root: HTMLElement) {
  const title = h(doc, 'div', 'top');
  title.append(h(doc, 'span', 'op-title', 'Settings · Kodee Jump'));

  // sign-in: a plain link, so the browser goes to Google and comes back
  const notice = h(doc, 'div', 'op-msg');
  notice.setAttribute('role', 'alert');
  notice.hidden = true;
  const signIn = h(doc, 'a', 'btn primary', 'Sign in with Google');
  signIn.href = LOGIN_PATH;
  const signedOut = h(doc, 'div', 'op-signin');
  signedOut.append(signIn, h(doc, 'div', 'op-note dim', 'Use the Google account an admin added to this panel.'));
  signedOut.hidden = true;

  // who is signed in
  const meEmail = h(doc, 'b');
  const meOwner = h(doc, 'i', 'op-tag', 'owner');
  const signOut = button(doc, 'Sign out');
  const accountMsg = h(doc, 'div', 'op-msg');
  const account = h(doc, 'div', 'op-account');
  {
    const who = h(doc, 'div', 'op-pinfo');
    const line = h(doc, 'span', undefined, 'Signed in as');
    const name = h(doc, 'div');
    name.append(meEmail, meOwner);
    who.append(line, name);
    account.append(who, signOut);
  }
  account.hidden = true;
  const status = h(doc, 'div', 'pill');

  // everything that needs a session
  const main = h(doc, 'div', 'op-main');

  // event and game settings
  const eventName = h(doc, 'input');
  eventName.maxLength = 60;
  eventName.required = true;
  const prizes = h(doc, 'input');
  prizes.maxLength = 120;
  const seg = h(doc, 'div', 'op-seg');
  const diffs = DIFFICULTIES.map(([value, label]) => {
    const l = h(doc, 'label');
    const r = h(doc, 'input');
    r.type = 'radio';
    r.name = 'difficulty';
    r.value = String(value);
    l.append(r, label);
    seg.append(l);
    return r;
  });
  const pack = h(doc, 'select');
  const revive = toggle(doc, 'Revive by recruit');
  const bank = toggle(doc, 'Booth code required');
  const save = button(doc, 'SAVE SETTINGS', 'btn primary op-save');
  const saveMsg = h(doc, 'div', 'op-msg');
  const settingsForm = h(doc, 'form', 'op-settings');
  settingsForm.append(
    h(doc, 'h3', undefined, 'Event'),
    field(doc, 'Event name', eventName),
    field(doc, 'Prizes', prizes),
    h(doc, 'h3', undefined, 'Game'),
    h(doc, 'div', 'op-seglabel', 'Difficulty'),
    seg,
    field(doc, 'Content pack', pack),
    revive.row,
    bank.row,
    save,
    saveMsg,
  );

  // display
  const open = h(doc, 'a', 'btn', 'Open booth screen');
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  const noLink = h(doc, 'div', 'op-note dim');
  const awake = h(doc, 'div', 'op-note dim', AWAKE_NOTE);

  // iPad links: one per iPad, each with its own display key
  const links = h(doc, 'div', 'op-links');
  const linkLabel = h(doc, 'input');
  linkLabel.maxLength = LABEL_MAX;
  linkLabel.autocomplete = 'off';
  const newLink = button(doc, 'New link', 'btn primary');
  const linkForm = h(doc, 'form', 'op-add');
  linkForm.append(field(doc, 'Link label', linkLabel), newLink);
  const linksMsg = h(doc, 'div', 'op-msg');

  // admins: who may sign in to this panel
  const admins = h(doc, 'div', 'op-admins');
  const adminEmail = h(doc, 'input');
  adminEmail.type = 'email';
  adminEmail.maxLength = EMAIL_MAX;
  adminEmail.autocomplete = 'off';
  adminEmail.spellcheck = false;
  const addAdmin = button(doc, 'Add', 'btn primary');
  const adminForm = h(doc, 'form', 'op-add');
  adminForm.append(field(doc, 'Admin email', adminEmail), addAdmin);
  const adminsMsg = h(doc, 'div', 'op-msg');

  // now
  const statDefs: [keyof OpStateResponse['stats'], string][] = [
    ['playingNow', 'Playing now'], ['playersTotal', 'Players'], ['runsTotal', 'Rounds'],
    ['runsThisHour', 'This hour'], ['recruitsTotal', 'Recruits'], ['banksThisHour', 'Booth codes/h'],
  ];
  const statsBox = h(doc, 'div', 'op-stats');
  const statEls = statDefs.map(([, label]) => {
    const cell = h(doc, 'div');
    const num = h(doc, 'b');
    cell.append(num, h(doc, 'span', undefined, label));
    statsBox.append(cell);
    return num;
  });
  const health = h(doc, 'div', 'op-note dim');

  // hours and winners
  const hours = h(doc, 'div', 'op-hours');

  // players: search and hide (moderation of nicks on the booth screen)
  const search = h(doc, 'input');
  search.type = 'search';
  search.autocomplete = 'off';
  const players = h(doc, 'div', 'op-players');
  const playersMsg = h(doc, 'div', 'op-msg');

  // checklist
  const list = h(doc, 'ol', 'op-list');
  for (const step of CHECKLIST) list.append(h(doc, 'li', undefined, step));

  // danger zone
  const reset = button(doc, 'START NEW EVENT', 'btn danger op-danger');
  const confirmRow = h(doc, 'div', 'op-confirm');
  const cancel = button(doc, 'Cancel');
  const confirm = button(doc, 'Confirm reset', 'btn danger');
  confirmRow.append(
    h(doc, 'div', 'op-note', 'Start a new event? Tables and stats start from zero. Nothing is deleted from the server log.'),
    cancel,
    confirm,
  );
  confirmRow.hidden = true;
  const resetMsg = h(doc, 'div', 'op-msg');

  main.append(
    settingsForm,
    h(doc, 'h3', undefined, 'Display'),
    open,
    noLink,
    awake,
    h(doc, 'h3', undefined, 'iPad links'),
    links,
    linkForm,
    h(doc, 'div', 'op-note dim', 'Open a link once on its iPad. Revoke it and that iPad stops showing the booth screen.'),
    linksMsg,
    h(doc, 'h3', undefined, 'Now'),
    statsBox,
    health,
    h(doc, 'h3', undefined, 'Hours and winners'),
    hours,
    h(doc, 'div', 'op-note dim', 'The winner is picked only from rounds the server replayed.'),
    h(doc, 'h3', undefined, 'Players'),
    field(doc, 'Search nickname', search),
    players,
    h(doc, 'div', 'op-note dim', 'Hides the player everywhere, also after a nickname change.'),
    playersMsg,
    h(doc, 'h3', undefined, 'Admins'),
    admins,
    adminForm,
    h(doc, 'div', 'op-note dim', 'An admin signs in with that Google account. The owner cannot be removed.'),
    adminsMsg,
    h(doc, 'h3', undefined, 'How to run'),
    list,
    reset,
    confirmRow,
    resetMsg,
  );
  root.replaceChildren(title, notice, signedOut, account, accountMsg, status, main);

  function readForm(): Settings {
    const checked = diffs.find((r) => r.checked);
    return {
      eventName: eventName.value,
      prizes: prizes.value,
      difficulty: checked ? Number(checked.value) : 0,
      packId: pack.value,
      reviveEnabled: revive.box.checked,
      bankRequired: bank.box.checked,
    };
  }

  function fillForm(s: OpStateResponse['settings'], packs: OpStateResponse['packs']): void {
    eventName.value = s.eventName;
    prizes.value = s.prizes;
    for (const r of diffs) r.checked = Number(r.value) === s.difficulty;
    const options = packs.map((p) => {
      const o = h(doc, 'option', undefined, p.title);
      o.value = p.packId;
      return o;
    });
    if (!packs.some((p) => p.packId === s.packId)) {
      const o = h(doc, 'option', undefined, s.packId);
      o.value = s.packId;
      options.push(o);
    }
    pack.replaceChildren(...options);
    pack.value = s.packId;
    revive.box.checked = s.reviveEnabled;
    bank.box.checked = s.bankRequired;
  }

  function render(state: OpState): void {
    const text = statusText(state.status);
    status.textContent = text ?? `Server OK · ${state.data ? state.data.stats.playingNow : 0} playing`;
    status.className = text ? 'pill off' : 'pill';
    signedOut.hidden = state.status !== 'signedout';
    main.hidden = state.data === null;
    account.hidden = state.data === null;
    const data = state.data;
    if (!data) {
      // Signed out or session refused: nothing from the last session stays in the
      // page, least of all a booth screen link with its display key (review 07, R3).
      open.removeAttribute('href');
      for (const el of [hours, players, links, admins]) el.replaceChildren();
      for (const el of [saveMsg, resetMsg, playersMsg, linksMsg, adminsMsg, meEmail]) el.textContent = '';
      confirmRow.hidden = true;
      reset.hidden = false;
      return;
    }
    meEmail.textContent = data.me ? data.me.email : '';
    meOwner.hidden = !data.me?.owner;
    const view = opView(data);
    if (view.tabletUrl) open.href = view.tabletUrl;
    else open.removeAttribute('href');
    open.hidden = view.tabletUrl === null;
    noLink.textContent = view.noLink ?? '';
    noLink.hidden = view.noLink === null;
    statDefs.forEach(([k], i) => (statEls[i].textContent = String(data.stats[k])));
    health.textContent = view.health;
    hours.replaceChildren(
      ...data.hours.map((hr) => {
        const row = h(doc, 'div', 'op-hour');
        const head = h(doc, 'div');
        head.append(h(doc, 'b', 'mono', hr.label), ` · ${hr.final ? 'final' : 'open'}`);
        row.append(head);
        if (hr.winner) row.append(h(doc, 'span', undefined, `Winner: ${hr.winner.nick} · ${hr.winner.height}`));
        const sameAsWinner = hr.winner && hr.top && hr.top.nick === hr.winner.nick && hr.top.height === hr.winner.height;
        if (hr.top && !sameAsWinner) {
          const top = h(doc, 'span', undefined, `Top: ${hr.top.nick} · ${hr.top.height}`);
          if (hr.top.verify !== 'replay') top.append(' · ', h(doc, 'em', undefined, 'received only'));
          row.append(top);
        }
        if (!hr.winner && !hr.top) row.append(h(doc, 'span', 'dim', 'No scores'));
        return row;
      }),
    );
  }

  /** Rows with a Hide or Unhide button; `onHide` gets the player and the wanted state. */
  function renderPlayers(list: readonly OpPlayer[], onHide: (p: OpPlayer, hidden: boolean) => void): void {
    players.replaceChildren(
      ...list.slice(0, 50).map((p) => {
        const row = h(doc, 'div', p.hidden ? 'op-player is-hidden' : 'op-player');
        const info = h(doc, 'div', 'op-pinfo');
        const name = h(doc, 'b', undefined, p.nick);
        if (p.hidden) name.append(h(doc, 'i', 'op-tag', 'hidden'));
        info.append(name, h(doc, 'span', undefined, `${p.runs} ${p.runs === 1 ? 'round' : 'rounds'}${p.best ? ` · best ${p.best.height}` : ''}`));
        const b = button(doc, p.hidden ? 'Unhide' : 'Hide');
        b.addEventListener('click', () => onHide(p, !p.hidden));
        row.append(info, b);
        return row;
      }),
    );
    if (list.length === 0) players.replaceChildren(h(doc, 'div', 'op-note dim', 'No players.'));
  }

  /** One row per iPad link, newest first, with a Revoke button. */
  function renderLinks(list: readonly LinkView[], onRevoke: (link: LinkView) => void): void {
    links.replaceChildren(
      ...list.map((l) => {
        const row = h(doc, 'div', 'op-player op-link');
        const info = h(doc, 'div', 'op-pinfo');
        info.append(h(doc, 'b', undefined, l.label));
        if (l.url) {
          const a = h(doc, 'a', 'mono', l.url);
          a.href = l.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          info.append(a);
        } else {
          info.append(h(doc, 'span', undefined, 'No valid address'));
        }
        const b = button(doc, 'Revoke');
        b.addEventListener('click', () => onRevoke(l));
        row.append(info, b);
        return row;
      }),
    );
    if (list.length === 0) links.replaceChildren(h(doc, 'div', 'op-note dim', 'No iPad links.'));
  }

  /** One row per admin; every admin but the owner has a Remove button. */
  function renderAdmins(list: readonly OpAdmin[], onRemove: (admin: OpAdmin) => void): void {
    admins.replaceChildren(
      ...list.map((a) => {
        const row = h(doc, 'div', 'op-player op-admin');
        const info = h(doc, 'div', 'op-pinfo');
        const marks = h(doc, 'span', 'op-marks');
        if (a.owner) marks.append(h(doc, 'i', 'op-tag', 'owner'));
        if (a.signedIn) marks.append(h(doc, 'i', 'op-tag on', 'signed in'));
        info.append(h(doc, 'b', undefined, a.email), marks);
        row.append(info);
        if (!a.owner) {
          const b = button(doc, 'Remove');
          b.addEventListener('click', () => onRemove(a));
          row.append(b);
        }
        return row;
      }),
    );
    if (list.length === 0) admins.replaceChildren(h(doc, 'div', 'op-note dim', 'No admins.'));
  }

  return {
    search, playersMsg, renderPlayers,
    notice, signIn, signOut, accountMsg,
    links, linkForm, linkLabel, newLink, linksMsg, renderLinks,
    admins, adminForm, adminEmail, addAdmin, adminsMsg, renderAdmins,
    settingsForm, eventName, prizes, diffs, pack, revive: revive.box, bank: bank.box,
    save, saveMsg, reset, confirmRow, cancel, confirm, resetMsg, readForm, fillForm, render,
  };
}

export type Panel = ReturnType<typeof buildPanel>;
