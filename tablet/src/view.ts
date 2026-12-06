// Booth screen rendering (docs/dizajn.md, section 5; design/ekrani-stand.html).
// The structure is built once; every read only changes text, classes and
// positions in place, so the QR, the pictures and a lit row are not rebuilt
// every second. Every text from the server goes in through textContent only,
// never as markup (I8).
import type { TabletResponse } from '@hakaton/contract';
import { IDES, KODEE_REGULAR, KOTLIN, LOGO, POSES } from './assets';
import type { TabletState } from './logic';
import { qrSvg } from './qr';
import { litAt, progress, rowKey, TABLE_MS, TOWER_MS, type Rotation } from './rotation';
import { layout, pct, sections, towerTop } from './tower';

const SVG_NS = 'http://www.w3.org/2000/svg';
const KODEE_SIZE = 10.6; // cqmin
const CREDIT = 'Kodee by JetBrains s.r.o. · CC BY 4.0';

type Doc = Pick<Document, 'createElement' | 'createElementNS'>;

function h<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function img(doc: Doc, src: string, alt = '', className?: string): HTMLImageElement {
  const node = h(doc, 'img', className);
  node.src = src;
  node.alt = alt;
  return node;
}

function setText(node: { textContent: string | null }, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Small glyphs from the sketch, built with DOM calls. */
function icon(doc: Doc, kind: 'hollow' | 'off' | 'mark', className?: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  if (className) svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, attrs: Record<string, string>): void => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  if (kind === 'mark') {
    svg.setAttribute('viewBox', '0 0 22 26');
    add('path', { d: 'M3 2 H19 V24 L11 17.5 L3 24 Z', fill: 'currentColor' });
  } else if (kind === 'hollow') {
    svg.setAttribute('viewBox', '0 0 20 20');
    add('circle', { cx: '10', cy: '10', r: '6.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.4' });
  } else {
    svg.setAttribute('viewBox', '0 0 20 20');
    add('circle', { cx: '10', cy: '10', r: '7.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' });
    add('path', { d: 'M4.6 15.4 L15.4 4.6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
  }
  return svg;
}

function topBar(doc: Doc): HTMLDivElement {
  const top = h(doc, 'div', 'top');
  const mark = h(doc, 'div', 'jbmark');
  mark.append(img(doc, LOGO, 'JetBrains'));
  const tab = h(doc, 'div', 'tab');
  tab.append(img(doc, KOTLIN), 'Main.kt');
  top.append(mark, tab);
  return top;
}

function creditRow(doc: Doc): HTMLDivElement {
  const row = h(doc, 'div', 's-srow');
  const plate = h(doc, 'span', 'plate');
  plate.append(img(doc, LOGO, 'JetBrains'));
  row.append(plate, h(doc, 'span', undefined, CREDIT));
  return row;
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** joinUrl as people type it: host and path, without the scheme. */
export function shortUrl(joinUrl: string): string {
  try {
    const u = new URL(joinUrl);
    return u.host + (u.pathname === '/' ? '' : u.pathname);
  } catch {
    return joinUrl;
  }
}

export interface Booth {
  update(state: TabletState, rot: Rotation, now: number, receivedAt: number): void;
}

export function createBooth(doc: Doc, root: HTMLElement): Booth {
  // ---- before the first good read: the IDE while it starts ----
  const connect = h(doc, 'div', 'stand c-screen');
  const cState = h(doc, 'div', 'c-state', 'Connecting…');
  {
    const wrap = h(doc, 'div', 'c-wrap');
    const row = h(doc, 'div', 'c-row');
    const col = h(doc, 'div');
    const bar = h(doc, 'div', 'c-bar');
    bar.append(h(doc, 'i'));
    col.append(cState, bar, h(doc, 'div', 'c-sub dim', 'Trying again every second'));
    row.append(img(doc, KODEE_REGULAR), col);
    wrap.append(h(doc, 'h1', 's-title c-title mono', 'KODEE JUMP'), row);
    const status = h(doc, 'div', 'status');
    status.append(creditRow(doc));
    connect.append(topBar(doc), wrap, status);
  }

  // ---- the booth screen ----
  const screen = h(doc, 'div', 'stand s-screen');
  const top = topBar(doc);
  const eventName = h(doc, 'b');
  const eventPrizes = h(doc, 'span');
  {
    const ev = h(doc, 'div', 's-event');
    ev.append(eventName, eventPrizes);
    top.append(h(doc, 'div', 'spacer'), ev);
  }

  const tabTower = h(doc, 'span', 'on', 'Tower');
  const tabTable = h(doc, 'span', undefined, 'Leaderboard');
  const prog = h(doc, 'i');

  // view A: the tower
  const editor = h(doc, 'div', 's-editor');
  const bands = h(doc, 'div', 's-axis s-bands');
  const gutter = h(doc, 'div', 's-axis s-gutax mono');
  const gutterSections = h(doc, 'div', 's-fill');
  const recMark = icon(doc, 'mark', 's-mark');
  const codeAxis = h(doc, 'div', 's-axis s-codeax');
  const rec = h(doc, 'div', 's-rec');
  const recNum = h(doc, 'span', 's-rec-num mono');
  const recWho = h(doc, 'span', 's-rec-who');
  const climbers = h(doc, 'div', 's-fill');
  const more = h(doc, 'div', 's-more mono');
  {
    const label = h(doc, 'div', 's-rec-label');
    label.append(h(doc, 'span', 's-rec-tag mono', 'RECORD'), recNum, recWho);
    rec.append(label);
    gutter.append(gutterSections, recMark);
    codeAxis.append(rec, climbers);
    editor.append(bands, h(doc, 'div', 's-gutline'), gutter, codeAxis, more);
  }

  // view B: the leaderboards
  const tables = h(doc, 'div', 's-tables');
  const hourLabel = h(doc, 'b', 'mono');
  const hourCloses = h(doc, 'span', 'dim');
  const tableBody = h(doc, 'div', 'body');
  const recrWin = h(doc, 'div', 'toolwin s-recr');
  const recrBody = h(doc, 'div', 'body');
  {
    const tableWin = h(doc, 'div', 'toolwin s-table');
    const bar = h(doc, 'div', 'bar');
    bar.append(hourLabel, hourCloses);
    tableWin.append(bar, tableBody);
    recrWin.append(h(doc, 'div', 'bar', 'Top recruiters'), recrBody);
    tables.append(tableWin, recrWin);
  }

  const viewCol = h(doc, 'div', 's-view');
  {
    const tabs = h(doc, 'div', 's-tabs');
    tabs.append(tabTower, tabTable, h(doc, 'span', 's-every', `${TOWER_MS / 1000} s · ${TABLE_MS / 1000} s`));
    const progBar = h(doc, 'div', 's-prog');
    progBar.append(prog);
    viewCol.append(tabs, progBar, editor, tables);
  }

  // fixed right column
  const fixed = h(doc, 'div', 's-fixed');
  const qrBox = h(doc, 'div', 's-qr');
  const url = h(doc, 'div', 's-url mono');
  const keys = [h(doc, 'div', 'key'), h(doc, 'div', 'key'), h(doc, 'div', 'key')];
  const codeBar = h(doc, 'i');
  const codeLeft = h(doc, 'span', 's-left mono');
  {
    const join = h(doc, 'div', 's-join');
    const scan = h(doc, 'div', 's-scan');
    scan.append('Scan', h(doc, 'br'), 'to play');
    join.append(qrBox, scan);
    const booth = h(doc, 'div', 'toolwin s-booth');
    const body = h(doc, 'div', 'body s-codebody');
    const keyRow = h(doc, 'div', 's-keys');
    keyRow.append(...keys);
    const bar = h(doc, 'div', 's-bar');
    bar.append(codeBar);
    body.append(keyRow, h(doc, 'span', 's-sub', "Enter it on your phone to put your score on this hour's table"), bar, codeLeft);
    booth.append(h(doc, 'div', 'bar', 'Booth code'), body);
    fixed.append(h(doc, 'h1', 's-title mono', 'KODEE JUMP'), join, url, booth);
  }

  // status bar
  const playing = h(doc, 'b', 'mono');
  const thisHour = h(doc, 'b', 'mono');
  const pillOffline = h(doc, 'span', 'pill off');
  const pillLenient = h(doc, 'span', 'pill off');
  const status = h(doc, 'div', 'status');
  {
    const row1 = creditRow(doc);
    const nowEl = h(doc, 'span', 's-now');
    nowEl.append(playing, ' playing now · ', thisHour, ' this hour');
    row1.append(h(doc, 'span', 'spacer'), nowEl);
    const row2 = h(doc, 'div', 's-srow');
    const legend = h(doc, 'span', 's-legend');
    legend.append(icon(doc, 'hollow'), 'received, not replayed by the server');
    pillOffline.append(icon(doc, 'off'), 'offline — showing last data');
    pillLenient.append(icon(doc, 'hollow'), 'receiving only — scores are not replayed');
    // No "key not valid" mark here: a 401 drops the picture, and the start screen says it (task 10).
    row2.append(legend, h(doc, 'span', 'spacer'), pillOffline, pillLenient);
    status.append(row1, row2);
  }

  const body = h(doc, 'div', 's-body');
  body.append(viewCol, fixed);
  screen.append(top, body, status);
  root.replaceChildren(connect, screen);

  // ---- what was drawn last, so unchanged parts are left alone ----
  let drawnTop = -1;
  let drawnTower = '';
  let drawnTable = '';
  let drawnRecr = '';
  let drawnJoin: string | null = null;
  let rowEls: { key: string; el: HTMLElement }[] = [];

  /**
   * A 401 drops the picture (task 10): nothing from the last good read stays
   * in the page, hidden or not, and the next good read draws everything anew.
   */
  function clearPicture(): void {
    if (drawnJoin === null && drawnTop === -1) return;
    for (const el of [bands, gutterSections, climbers, tableBody, recrBody, qrBox]) el.replaceChildren();
    for (const el of [eventName, eventPrizes, recNum, recWho, more, hourLabel, hourCloses, url, codeLeft, playing, thisHour, ...keys]) setText(el, '');
    rowEls = [];
    drawnTop = -1;
    drawnTower = '';
    drawnTable = '';
    drawnRecr = '';
    drawnJoin = null;
  }

  function drawSections(axisTop: number): void {
    const bandEls: HTMLElement[] = [];
    const gutEls: HTMLElement[] = [];
    for (const s of sections(axisTop)) {
      const band = h(doc, 'div', s.ide < 0 ? 's-band air' : 's-band');
      const strip = h(doc, 'div', s.ide < 0 ? 's-strip air' : 's-strip');
      for (const el of [band, strip]) {
        el.style.setProperty('bottom', `${pct(s.start, axisTop)}%`);
        el.style.setProperty('height', `${pct(s.size, axisTop)}%`);
        if (s.ide >= 0) el.style.setProperty('--c', IDES[s.ide].color);
      }
      const sec = h(doc, 'div', 's-sec');
      sec.style.setProperty('bottom', `${pct(s.start, axisTop)}%`);
      if (s.ide >= 0) sec.append(img(doc, IDES[s.ide].icon));
      sec.append(h(doc, 'b', undefined, s.ide >= 0 ? IDES[s.ide].name : 'Air'));
      bandEls.push(band);
      gutEls.push(strip, sec);
    }
    for (let n = 0; n <= axisTop; n += 200) {
      const num = h(doc, 'span', 's-num mono', String(n));
      num.style.setProperty('bottom', `${pct(n, axisTop)}%`);
      gutEls.push(num);
    }
    bands.replaceChildren(...bandEls);
    gutterSections.replaceChildren(...gutEls);
  }

  function drawTower(data: TabletResponse, axisTop: number): void {
    const { placed, more: rest } = layout(data.tower);
    const els = placed.map((p) => {
      const pose = POSES[p.pose];
      const size = KODEE_SIZE * pose.scale;
      const box = h(doc, 'div', 's-p');
      box.style.setProperty('left', `${p.left}%`);
      box.style.setProperty('bottom', `${pct(p.height, axisTop)}%`);
      const pic = img(doc, pose.src);
      pic.style.setProperty('width', `${size.toFixed(2)}cqmin`);
      pic.style.setProperty('height', `${size.toFixed(2)}cqmin`);
      pic.style.setProperty('margin-bottom', `-${(size * (1 - pose.feet)).toFixed(2)}cqmin`);
      pic.style.setProperty('transform', `rotate(${p.tilt}deg)`);
      box.append(pic, h(doc, 'span', 'mono', p.nick));
      return box;
    });
    climbers.replaceChildren(...els);
    setText(more, rest > 0 ? `+${rest} more` : '');
    more.hidden = rest === 0;
  }

  function drawTable(data: TabletResponse): void {
    rowEls = data.table.map((r) => {
      const row = h(doc, 'div', 's-tr');
      const mark = h(doc, 'span');
      if (r.verify !== 'replay') {
        mark.className = 's-recv';
        mark.append(icon(doc, 'hollow'), 'received');
        row.classList.add('flagged');
      }
      row.append(h(doc, 'span', 'r', String(r.rank)), h(doc, 'span', 'n', r.nick), mark, h(doc, 'span', 'h', String(r.height)));
      return { key: rowKey(r), el: row };
    });
    if (rowEls.length === 0) {
      tableBody.replaceChildren(h(doc, 'div', 's-empty dim', 'No scores this hour yet. Be the first!'));
    } else {
      tableBody.replaceChildren(...rowEls.map((r) => r.el));
    }
  }

  function drawRecruiters(data: TabletResponse): void {
    recrBody.replaceChildren(
      ...data.recruiters.map((r) => {
        const row = h(doc, 'div', 's-tr');
        row.append(h(doc, 'span', 'r', String(r.rank)), h(doc, 'span', 'n', r.nick), h(doc, 'span', 'h', String(r.count)));
        return row;
      }),
    );
  }

  return {
    update(state, rot, now, receivedAt) {
      const data = state.snapshot;
      connect.hidden = data !== null;
      screen.hidden = data === null;
      setText(cState, state.status === 'unauthorized' ? 'Display key not valid' : 'Connecting…');
      if (!data) {
        clearPicture();
        return;
      }

      const elapsed = Math.max(0, (now - receivedAt) / 1000);

      setText(eventName, data.event.name);
      setText(eventPrizes, data.event.prizes ? ` · ${data.event.prizes}` : '');

      const onTower = rot.view === 'tower';
      tabTower.classList.toggle('on', onTower);
      tabTable.classList.toggle('on', !onTower);
      editor.hidden = !onTower;
      tables.hidden = onTower;
      prog.style.setProperty('width', `${(progress(rot, now) * 100).toFixed(1)}%`);

      // tower
      const axisTop = towerTop(data.record, data.tower);
      if (axisTop !== drawnTop) {
        drawSections(axisTop);
        drawnTop = axisTop;
        drawnTower = '';
      }
      const towerKey = JSON.stringify(data.tower);
      if (towerKey !== drawnTower) {
        drawTower(data, axisTop);
        drawnTower = towerKey;
      }
      rec.hidden = data.record === null;
      recMark.style.setProperty('display', data.record === null ? 'none' : '');
      if (data.record) {
        const at = `${pct(data.record.height, axisTop)}%`;
        rec.style.setProperty('bottom', at);
        recMark.style.setProperty('bottom', at);
        setText(recNum, String(data.record.height));
        setText(recWho, `· ${data.record.nick}`);
      }

      // tables
      setText(hourLabel, data.hour.label);
      setText(hourCloses, ` · closes in ${clock(data.hour.closesInSec - elapsed)}`);
      const tableKey = JSON.stringify(data.table);
      if (tableKey !== drawnTable) {
        drawTable(data);
        drawnTable = tableKey;
      }
      const lit = litAt(rot, now);
      for (const r of rowEls) r.el.classList.toggle('lit', lit.has(r.key));
      const recrKey = JSON.stringify(data.recruiters);
      if (recrKey !== drawnRecr) {
        drawRecruiters(data);
        drawnRecr = recrKey;
      }
      const solo = data.recruiters.length === 0;
      tables.classList.toggle('solo', solo);
      recrWin.hidden = solo;

      // fixed column
      if (data.joinUrl !== drawnJoin) {
        try {
          qrBox.replaceChildren(qrSvg(doc, data.joinUrl));
        } catch {
          // Too long for a QR: the address under it still shows (review 07, R7).
          qrBox.replaceChildren();
        }
        drawnJoin = data.joinUrl;
      }
      setText(url, shortUrl(data.joinUrl));
      const code = data.bank.code;
      fixed.classList.toggle('nocode', code === null);
      if (code) {
        keys.forEach((k, i) => setText(k, code[i] === undefined ? '–' : String(code[i])));
        const left = Math.max(0, Math.ceil(data.bank.changesInSec - elapsed));
        codeBar.style.setProperty('width', `${Math.min(100, (left / 60) * 100).toFixed(1)}%`);
        setText(codeLeft, `changes in ${left} s`);
      }

      // status bar
      setText(playing, String(data.stats.playingNow));
      setText(thisHour, String(data.stats.playersThisHour));
      const offline = state.status !== 'ok';
      pillOffline.classList.toggle('on', offline);
      pillOffline.classList.toggle('off', !offline);
      pillOffline.hidden = !offline;
      const lenient = data.verifyMode === 'lenient';
      pillLenient.classList.toggle('on', lenient);
      pillLenient.classList.toggle('off', !lenient);
      pillLenient.hidden = !lenient;
    },
  };
}
