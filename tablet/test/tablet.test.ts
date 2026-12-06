import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TabletResponse } from '@hakaton/contract';
import { chooseKey, classify, poll, readKeyFromHash, recordView, rows, type TabletState } from '../src/logic';
import { start, type View } from '../src/rotation';
import { createBooth } from '../src/view';
import { FakeEl, fakeDoc, visibleText } from './fake-dom';

// The example from docs/ugovor.md, section 7.
const SAMPLE: TabletResponse = {
  v: 18377,
  verifyMode: 'replay',
  event: { name: 'Hakaton 2026', prizes: 'Kodee za rekord sata' },
  joinUrl: 'https://hakaton.autoservisx.rs/',
  hour: { hour: 495922, label: '10:00–11:00', closesInSec: 1740 },
  bank: { required: true, symbols: 10, code: [3, 0, 5], changesInSec: 41 },
  tower: [{ nick: 'Kodee-4821', height: 412 }],
  table: [{ rank: 1, nick: 'Mika', height: 1290, verify: 'replay' }],
  recruiters: [{ rank: 1, nick: 'Kodee-4821', count: 3 }],
  record: { nick: 'Mika', height: 1290, verify: 'replay' },
  stats: { playingNow: 12, playersThisHour: 57 },
};

const OURS = { 'Content-Type': 'application/json', 'X-Contract-Version': '3' };

function json(body: unknown, status = 200, headers: Record<string, string> = OURS): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/** Visible text of the booth screen for one state, in one view. */
function render(state: TabletState, view: View = 'tower'): string {
  const root = new FakeEl('div');
  const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
  booth.update(state, { ...start(0), view }, 0, 0);
  return visibleText(root);
}

describe('display key', () => {
  it('reads the key from #k=', () => {
    expect(readKeyFromHash('#k=4f3e2d1c')).toBe('4f3e2d1c');
    expect(readKeyFromHash('')).toBeNull();
    expect(readKeyFromHash('#x=1')).toBeNull();
    expect(readKeyFromHash('#k=')).toBeNull();
  });
  it('takes the key from the address over the stored one and asks to clear the address', () => {
    expect(chooseKey('#k=new', 'old')).toEqual({ key: 'new', store: true, clearHash: true });
  });
  it('uses the stored key when the address has none', () => {
    expect(chooseKey('', 'old')).toEqual({ key: 'old', store: false, clearHash: false });
    expect(chooseKey('', null)).toEqual({ key: null, store: false, clearHash: false });
  });
});

describe('classify', () => {
  it('counts only answers with the contract header', () => {
    expect(classify(200, true)).toBe('ok');
    expect(classify(200, false)).toBe('offline');
    expect(classify(502, false)).toBe('offline');
    expect(classify(401, false)).toBe('offline');
  });
  it('401 from our server means the key is not valid', () => {
    expect(classify(401, true)).toBe('unauthorized');
  });
  it('other statuses from our server keep the page waiting', () => {
    expect(classify(404, true)).toBe('offline');
    expect(classify(503, true)).toBe('offline');
  });
});

describe('rows and record', () => {
  it('the example from section 7 gives the expected rows', () => {
    expect(rows(SAMPLE)).toEqual([{ rank: 1, nick: 'Mika', height: 1290, flagged: false }]);
    expect(recordView(SAMPLE)).toEqual({ nick: 'Mika', height: 1290, flagged: false });
  });
  it('marks rows that were not replayed', () => {
    const data: TabletResponse = {
      ...SAMPLE,
      table: [
        { rank: 1, nick: 'Mika', height: 1290, verify: 'replay' },
        { rank: 2, nick: 'Jana', height: 900, verify: 'bounds' },
        { rank: 3, nick: 'Ana', height: 10, verify: 'none' },
      ],
      record: { nick: 'Jana', height: 2000, verify: 'bounds' },
    };
    expect(rows(data).map((r) => r.flagged)).toEqual([false, true, true]);
    expect(recordView(data)).toEqual({ nick: 'Jana', height: 2000, flagged: true });
  });
  it('no record yet is null', () => {
    expect(recordView({ ...SAMPLE, record: null })).toBeNull();
  });
});

describe('poll', () => {
  const start: TabletState = { status: 'connecting', snapshot: null };

  it('sends the display key and keeps a good answer', async () => {
    let sent: Headers | undefined;
    const next = await poll(async (_url, init) => {
      sent = new Headers(init?.headers);
      return json(SAMPLE);
    }, 'k1', start);
    expect(sent?.get('X-Display-Key')).toBe('k1');
    expect(next).toEqual({ status: 'ok', snapshot: SAMPLE, contract: 3 });
  });

  it('502 with HTML and no contract header is "no connection" and the last picture stays', async () => {
    const prev: TabletState = { status: 'ok', snapshot: SAMPLE };
    const next = await poll(async () => new Response('<html><body>502 Bad Gateway</body></html>', {
      status: 502, headers: { 'Content-Type': 'text/html' },
    }), 'k1', prev);
    expect(next.status).toBe('offline');
    expect(next.snapshot).toBe(SAMPLE);
  });

  it('a network error keeps the last picture', async () => {
    const prev: TabletState = { status: 'ok', snapshot: SAMPLE };
    const next = await poll(async () => { throw new TypeError('Failed to fetch'); }, 'k1', prev);
    expect(next).toEqual({ status: 'offline', snapshot: SAMPLE });
  });

  it('a Wi-Fi login page with status 200 and no header is not counted', async () => {
    const next = await poll(async () => json(SAMPLE, 200, { 'Content-Type': 'application/json' }), 'k1', start);
    expect(next).toEqual({ status: 'offline', snapshot: null });
  });

  it('a body that is not the tablet answer is not counted', async () => {
    const prev: TabletState = { status: 'ok', snapshot: SAMPLE };
    const next = await poll(async () => new Response('not json', { status: 200, headers: OURS }), 'k1', prev);
    expect(next).toEqual({ status: 'offline', snapshot: SAMPLE });
    const next2 = await poll(async () => json({ hello: 1 }), 'k1', prev);
    expect(next2).toEqual({ status: 'offline', snapshot: SAMPLE });
  });

  it('401 from our server says the key is not valid and drops the picture (task 10: a revoked link)', async () => {
    const prev: TabletState = { status: 'ok', snapshot: SAMPLE };
    const next = await poll(async () => json({ error: 'unauthorized', message: 'x' }, 401), 'k1', prev);
    expect(next).toEqual({ status: 'unauthorized', snapshot: null });
  });

  it('404 from our server before the route exists keeps waiting', async () => {
    const next = await poll(async () => json({ error: 'not_found', message: 'x' }, 404), 'k1', start);
    expect(next).toEqual({ status: 'offline', snapshot: null });
  });
});

describe('booth screen', () => {
  it('without a picture shows "Connecting…", never an empty page', () => {
    expect(render({ status: 'connecting', snapshot: null })).toContain('Connecting…');
    expect(render({ status: 'offline', snapshot: null })).toContain('Connecting…');
  });

  it('401 without a picture says the key is not valid', () => {
    expect(render({ status: 'unauthorized', snapshot: null })).toContain('Display key not valid');
  });

  it('a 401 after a good read leaves only "Display key not valid", nothing of the old picture (task 10)', async () => {
    const answers = [json(SAMPLE), json({ error: 'unauthorized', message: 'x' }, 401)];
    const fetchFn = async () => answers.shift()!;
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    let state: TabletState = { status: 'connecting', snapshot: null };
    state = await poll(fetchFn, 'k1', state);
    booth.update(state, start(0), 0, 0);
    expect(visibleText(root)).toContain('Mika');
    state = await poll(fetchFn, 'k1', state);
    expect(state).toEqual({ status: 'unauthorized', snapshot: null });
    booth.update(state, start(0), 1000, 0);
    const text = visibleText(root);
    expect(text).toContain('Display key not valid');
    expect(text).not.toContain('Connecting…');
    // Not on screen, and not left in the page either, hidden or not.
    const all = root.textContent;
    for (const old of ['Mika', 'Kodee-4821', 'Hakaton 2026', 'Kodee za rekord sata', 'hakaton.autoservisx.rs', '10:00–11:00', '1290']) {
      expect(all, old).not.toContain(old);
    }
    expect(root.all().some((e) => e.tagName === 'svg' && e.attrs['aria-label'] !== undefined)).toBe(false);
    // A good read after that draws the picture again.
    booth.update({ status: 'ok', snapshot: SAMPLE }, start(0), 2000, 2000);
    expect(visibleText(root)).toContain('Mika');
    expect(visibleText(root)).not.toContain('Display key not valid');
  });

  it('shows the event, the record, the code and the short join address', () => {
    const text = render({ status: 'ok', snapshot: SAMPLE });
    expect(text).toContain('Hakaton 2026');
    expect(text).toContain('RECORD');
    expect(text).toContain('1290');
    expect(text).toContain('Mika');
    expect(text).toContain('305');
    expect(text).toContain('hakaton.autoservisx.rs');
    expect(text).toContain('KODEE JUMP');
    expect(text).toContain('Kodee by JetBrains s.r.o. · CC BY 4.0');
    expect(text).not.toContain('offline — showing last data');
  });

  it('the leaderboard view shows the hour label and the rows', () => {
    const text = render({ status: 'ok', snapshot: SAMPLE }, 'table');
    expect(text).toContain('10:00–11:00');
    expect(text).toContain('Top recruiters');
    expect(text).toContain('Kodee-4821');
  });

  it('keeps the last picture with an "offline" mark', () => {
    const text = render({ status: 'offline', snapshot: SAMPLE });
    expect(text).toContain('offline — showing last data');
    expect(text).toContain('Mika');
  });

  it('marks a row that was not replayed', () => {
    const data: TabletResponse = { ...SAMPLE, table: [{ rank: 1, nick: 'Jana', height: 900, verify: 'bounds' }] };
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    booth.update({ status: 'ok', snapshot: data }, { ...start(0), view: 'table' }, 0, 0);
    expect(root.all().filter((e) => e.className.includes('flagged')).length).toBe(1);
    expect(visibleText(root)).toContain('received');
  });

  it('no code: the booth code is hidden and the QR takes its place', () => {
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    booth.update({ status: 'ok', snapshot: { ...SAMPLE, bank: { ...SAMPLE.bank, code: null } } }, start(0), 0, 0);
    expect(root.all().some((e) => e.className.includes('nocode'))).toBe(true);
  });

  it('no recruiters: the hour table takes the full width', () => {
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    booth.update({ status: 'ok', snapshot: { ...SAMPLE, recruiters: [] } }, { ...start(0), view: 'table' }, 0, 0);
    expect(root.all().some((e) => e.className.split(' ').includes('solo'))).toBe(true);
    expect(visibleText(root)).not.toContain('Top recruiters');
  });

  it('no record and an empty tower do not throw', () => {
    expect(() => render({ status: 'ok', snapshot: { ...SAMPLE, record: null, tower: [], table: [] } })).not.toThrow();
  });

  it('the QR is built once while joinUrl stays the same (no rebuild every second)', () => {
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    booth.update({ status: 'ok', snapshot: SAMPLE }, start(0), 0, 0);
    const qr = root.all().find((e) => e.tagName === 'svg' && e.attrs['aria-label'] !== undefined);
    for (let i = 1; i <= 10; i++) booth.update({ status: 'ok', snapshot: { ...SAMPLE, v: SAMPLE.v + i } }, start(0), i * 1000, i * 1000);
    expect(qr).toBeDefined();
    expect(root.all().find((e) => e.tagName === 'svg' && e.attrs['aria-label'] !== undefined)).toBe(qr);
  });

  it('a nick with markup reaches the page as plain text, in every text field', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const data: TabletResponse = {
      ...SAMPLE,
      event: { name: bad, prizes: bad },
      tower: [{ nick: bad, height: 5 }],
      table: [{ rank: 1, nick: bad, height: 5, verify: 'replay' }],
      recruiters: [{ rank: 1, nick: bad, count: 1 }],
      record: { nick: bad, height: 5, verify: 'replay' },
    };
    const root = new FakeEl('div');
    const booth = createBooth(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    booth.update({ status: 'ok', snapshot: data }, start(0), 0, 0);
    const leaves = root.all().filter((e) => e.children.length === 0 && e.textContent.includes(bad));
    expect(leaves.length).toBeGreaterThanOrEqual(5);
    expect(root.all().filter((e) => e.tagName === 'img').every((e) => !e.src.includes('x onerror'))).toBe(true);
  });
});

describe('source', () => {
  const FORBIDDEN = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser|srcdoc|\beval\(|new Function|javascript:/;
  const src = fileURLToPath(new URL('../src', import.meta.url));

  it('the pattern catches a markup write', () => {
    expect(FORBIDDEN.test('el.inner' + 'HTML = x')).toBe(true);
    expect(FORBIDDEN.test('el.insertAdjacent' + 'HTML("beforeend", x)')).toBe(true);
  });

  it('tablet/src never writes markup from text (I8)', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    files.push('../index.html');
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(FORBIDDEN.test(readFileSync(join(src, f), 'utf8')), f).toBe(false);
    }
  });
});
