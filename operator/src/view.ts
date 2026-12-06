// Operator panel rendering. Server text goes in through textContent only,
// never as markup (I8).
import { opView, statusText, type OpState } from './logic';

type Doc = Pick<Document, 'createElement'>;

function el<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function renderOpState(doc: Doc, root: HTMLElement, state: OpState): void {
  const parts: HTMLElement[] = [];
  const status = statusText(state.status);
  if (status) parts.push(el(doc, 'p', status, 'status'));

  if (state.data) {
    const view = opView(state.data);
    const link = el(doc, 'p');
    if (view.tabletUrl) {
      const a = el(doc, 'a', 'Stranica za iPad');
      a.href = view.tabletUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      link.append(a);
    } else {
      link.textContent = 'Stranica za iPad: server nije dao ispravnu adresu';
    }
    parts.push(link);

    const list = el(doc, 'dl');
    for (const [label, value] of view.lines) list.append(el(doc, 'dt', label), el(doc, 'dd', value));
    parts.push(list);
  }

  root.replaceChildren(...parts);
}
