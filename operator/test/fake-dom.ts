// A tiny stand-in for the DOM, enough for buildPanel. Vitest runs without a
// browser here. Writing markup into an element throws, so a test fails if
// the panel ever builds HTML from text.
export class FakeEl {
  readonly tagName: string;
  children: FakeEl[] = [];
  className = '';
  readonly attrs: Record<string, string> = {};
  readonly style = { setProperty: () => {} };
  hidden = false;
  disabled = false;
  checked = false;
  value = '';
  type = '';
  name = '';
  target = '';
  rel = '';
  private ownText = '';
  private readonly listeners: Record<string, (() => void)[]> = {};

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
  }

  get href(): string {
    return this.attrs.href ?? '';
  }

  set href(value: string) {
    this.attrs.href = value;
  }

  get textContent(): string {
    return this.children.length > 0 ? this.children.map((c) => c.textContent).join('') : this.ownText;
  }

  set textContent(value: string | null) {
    this.children = [];
    this.ownText = value ?? '';
  }

  append(...nodes: (FakeEl | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const text = new FakeEl('#text');
        text.ownText = node;
        this.children.push(text);
      } else {
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes: (FakeEl | string)[]): void {
    this.children = [];
    this.ownText = '';
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }

  removeAttribute(name: string): void {
    delete this.attrs[name];
  }

  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ??= []).push(fn);
  }

  click(): void {
    for (const fn of this.listeners.click ?? []) fn();
  }

  focus(): void {}

  set innerHTML(_value: string) {
    throw new Error('markup write is not allowed');
  }

  insertAdjacentHTML(): void {
    throw new Error('markup write is not allowed');
  }

  /** This element and everything under it, depth first. */
  all(): FakeEl[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}

export const fakeDoc = {
  createElement: (tag: string) => new FakeEl(tag),
};

/** Visible text: hidden elements and everything under them are left out. */
export function visibleText(el: FakeEl): string {
  if (el.hidden) return '';
  return el.children.length > 0 ? el.children.map(visibleText).join('') : el.textContent;
}

/** Visible elements with this tag and exactly this text. */
export function visibleByText(root: FakeEl, tag: string, text: string): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (el: FakeEl): void => {
    if (el.hidden) return;
    if (el.tagName === tag && el.textContent === text) out.push(el);
    el.children.forEach(walk);
  };
  walk(root);
  return out;
}
