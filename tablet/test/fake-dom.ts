// A tiny stand-in for the DOM, enough for the render functions. Vitest runs
// without a browser here. Writing markup into an element throws, so a test
// fails if the page ever builds HTML from text.
export class FakeEl {
  readonly tagName: string;
  children: FakeEl[] = [];
  className = '';
  readonly attrs: Record<string, string> = {};
  readonly styles: Record<string, string> = {};
  readonly style = { setProperty: (name: string, value: string) => void (this.styles[name] = value) };
  readonly classList = {
    add: (name: string) => this.classList.toggle(name, true),
    contains: (name: string) => this.className.split(' ').includes(name),
    toggle: (name: string, force?: boolean) => {
      const set = new Set(this.className.split(' ').filter(Boolean));
      const on = force ?? !set.has(name);
      if (on) set.add(name);
      else set.delete(name);
      this.className = [...set].join(' ');
      return on;
    },
  };
  hidden = false;
  src = '';
  alt = '';
  private ownText = '';

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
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
  createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
};

/** Visible text: hidden elements and everything under them are left out. */
export function visibleText(el: FakeEl): string {
  if (el.hidden) return '';
  return el.children.length > 0 ? el.children.map(visibleText).join('') : el.textContent;
}
