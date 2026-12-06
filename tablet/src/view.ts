// iPad page rendering. Every text from the server goes in through
// textContent only, never as markup (I8).
import { recordView, rows, type TabletState } from './logic';

type Doc = Pick<Document, 'createElement'>;

function el<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const NOT_REPLAYED = 'nije ponovljeno';

export function renderTablet(doc: Doc, root: HTMLElement, state: TabletState): void {
  const data = state.snapshot;
  if (!data) {
    root.replaceChildren(el(doc, 'p', state.status === 'unauthorized' ? 'Ključ prikaza ne važi' : 'Povezivanje', 'notice'));
    return;
  }

  const parts: HTMLElement[] = [];
  if (state.status === 'unauthorized') parts.push(el(doc, 'p', 'Ključ prikaza ne važi', 'banner'));
  else if (state.status !== 'ok') parts.push(el(doc, 'p', 'nema veze', 'banner'));

  parts.push(el(doc, 'h1', data.hour.label, 'hour'));
  if (data.verifyMode === 'lenient') parts.push(el(doc, 'p', 'Server nove rezultate samo prima, bez provere', 'lenient'));

  const table = el(doc, 'table', undefined, 'table');
  const head = el(doc, 'tr');
  head.append(el(doc, 'th', 'Mesto'), el(doc, 'th', 'Nadimak'), el(doc, 'th', 'Visina'), el(doc, 'th', ''));
  table.append(head);
  const list = rows(data);
  if (list.length === 0) {
    const empty = el(doc, 'tr');
    const cell = el(doc, 'td', 'Još nema rezultata ovog sata');
    cell.setAttribute('colspan', '4');
    empty.append(cell);
    table.append(empty);
  }
  for (const r of list) {
    const tr = el(doc, 'tr', undefined, r.flagged ? 'flagged' : undefined);
    tr.append(
      el(doc, 'td', String(r.rank)),
      el(doc, 'td', r.nick, 'nick'),
      el(doc, 'td', String(r.height)),
      el(doc, 'td', r.flagged ? NOT_REPLAYED : '', 'mark'),
    );
    table.append(tr);
  }
  parts.push(table);

  const rec = recordView(data);
  const record = el(doc, 'p', undefined, rec?.flagged ? 'record flagged' : 'record');
  record.append(el(doc, 'span', 'Rekord: '));
  if (rec) {
    record.append(el(doc, 'span', rec.nick, 'nick'), el(doc, 'span', `, ${rec.height}`));
    if (rec.flagged) record.append(el(doc, 'span', ` (${NOT_REPLAYED})`, 'mark'));
  } else {
    record.append(el(doc, 'span', 'još nema'));
  }
  parts.push(record);

  const join = el(doc, 'p', undefined, 'join');
  join.append(el(doc, 'span', 'Igraj: '), el(doc, 'span', data.joinUrl, 'url'));
  parts.push(join);

  root.replaceChildren(...parts);
}
