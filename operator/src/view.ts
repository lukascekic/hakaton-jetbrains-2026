// Operator panel (docs/dizajn.md, section 6; design/ekrani-stand.html, the
// "operater" screen). Built once; the settings form is filled from the server
// only while the operator is not editing it. Server text goes in through
// textContent only, never as markup (I8).
import type { OpStateResponse } from '@hakaton/contract';
import type { OpPlayer, Settings } from './command';
import { opView, statusText, type OpState } from './logic';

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
  'Enter the operator key and press Connect.',
  'Press START NEW EVENT, then Confirm reset.',
  'Pick the content pack and press SAVE SETTINGS.',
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

  // key
  const keyInput = h(doc, 'input');
  keyInput.type = 'password';
  keyInput.autocomplete = 'off';
  keyInput.spellcheck = false;
  const connect = button(doc, 'Connect', 'btn primary');
  const lock = button(doc, 'Lock');
  const keyForm = h(doc, 'form', 'op-key');
  const keyRow = h(doc, 'div', 'op-two');
  keyRow.append(connect, lock);
  keyForm.append(field(doc, 'Operator key', keyInput), keyRow);
  const status = h(doc, 'div', 'pill');

  // everything that needs a key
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
  const noLink = h(doc, 'div', 'op-note dim', 'The server gave no valid booth screen address.');
  const awake = h(doc, 'div', 'op-note dim', AWAKE_NOTE);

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
    h(doc, 'h3', undefined, 'How to run'),
    list,
    reset,
    confirmRow,
    resetMsg,
  );
  root.replaceChildren(title, keyForm, status, main);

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
    main.hidden = state.data === null;
    const data = state.data;
    if (!data) {
      // Locked or key refused: nothing from the last session stays in the page,
      // least of all the booth screen link with its display key (review 07, R3).
      open.removeAttribute('href');
      for (const el of [hours, players]) el.replaceChildren();
      for (const el of [saveMsg, resetMsg, playersMsg]) el.textContent = '';
      confirmRow.hidden = true;
      reset.hidden = false;
      return;
    }
    const view = opView(data);
    if (view.tabletUrl) open.href = view.tabletUrl;
    open.hidden = view.tabletUrl === null;
    noLink.hidden = view.tabletUrl !== null;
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

  return {
    search, playersMsg, renderPlayers,
    keyInput, keyForm, connect, lock, settingsForm, eventName, prizes, diffs, pack, revive: revive.box, bank: bank.box,
    save, saveMsg, reset, confirmRow, cancel, confirm, resetMsg, readForm, fillForm, render,
  };
}

export type Panel = ReturnType<typeof buildPanel>;
