// A tiny stand-in for the DOM, enough for the render functions. Vitest runs
// without a browser here. Writing markup into an element throws, so a test
// fails if the page ever builds HTML from text.
export class FakeEl {
  readonly tagName: string;
  children: FakeEl[] = [];
  className = '';
  readonly attrs: Record<string, string> = {};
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
};
