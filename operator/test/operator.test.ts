import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { OpStateResponse } from '@hakaton/contract';
import { BAD_LINK, classify, isOpState, LOGIN_PATH, loginDenied, NO_ACTIVE_LINK, opView, pollState, safeHttpUrl, type OpState } from '../src/logic';
import {
  adminEmailProblem, fetchAdmins, fetchPlayers, filterPlayers, linkLabelProblem, Pending, sendCommand, settingsBody, settingsProblem, uuidV4,
  type OpAdmin, type Settings,
} from '../src/command';
import { buildPanel } from '../src/view';
import { FakeEl, fakeDoc, visibleByText, visibleText } from './fake-dom';

const LINK_ID = '0123456789abcdef0123456789abcdef';

// The example from docs/ugovor.md, section 8, with the admin fields of contract v5.
const SAMPLE: OpStateResponse = {
  me: { email: 'owner@example.com', owner: true },
  tabletLinks: [{ id: LINK_ID, label: 'Booth iPad', url: 'https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c' }],
  settings: { eventName: 'Hakaton 2026', prizes: 'Kodee za rekord sata', difficulty: 2, packId: 'kotlin', reviveEnabled: true, bankRequired: true },
  packs: [{ packId: 'kotlin', title: 'Kotlin' }],
  tabletUrl: 'https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c',
  stats: { playersTotal: 143, runsTotal: 911, runsThisHour: 96, recruitsTotal: 31, banksThisHour: 22, mismatches: 0, notReplayed: 1, lateRuns: 2, playingNow: 12, rejectedSinceStart: 4 },
  hours: [
    { hour: 495921, label: '09:00–10:00', final: true, winner: { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10', nick: 'Mika', height: 1290 }, top: { nick: 'Mika', height: 1290, verify: 'replay' } },
    { hour: 495922, label: '10:00–11:00', final: false, winner: null, top: { nick: 'Jana', height: 900, verify: 'bounds' } },
  ],
  server: { epoch: 1, simVersion: 1, contractVersion: 1, verifyMode: 'replay', startedSecAgo: 512, restarts: 5, events: 2210 },
};

const OURS = { 'Content-Type': 'application/json', 'X-Contract-Version': '3' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: OURS });
}

describe('classify', () => {
  it('counts only answers with the contract header', () => {
    expect(classify(200, true)).toBe('ok');
    expect(classify(200, false)).toBe('offline');
    expect(classify(502, false)).toBe('offline');
    expect(classify(401, true)).toBe('unauthorized');
    expect(classify(404, true)).toBe('offline');
  });
});

describe('pollState', () => {
  const start: OpState = { status: 'connecting', data: null };

  it('never sends an Authorization header: the session cookie goes by itself', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const next = await pollState(async (input, i) => {
      url = String(input);
      init = i;
      return new Response(JSON.stringify(SAMPLE), { status: 200, headers: OURS });
    }, start);
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    expect(init?.credentials).toBe('same-origin');
    expect(url).toBe('/api/op/state');
    expect(next).toEqual({ status: 'ok', data: SAMPLE });
  });

  it('502 with HTML and no contract header is "no connection" and the last data stays', async () => {
    const prev: OpState = { status: 'ok', data: SAMPLE };
    const next = await pollState(async () => new Response('<html>502</html>', {
      status: 502, headers: { 'Content-Type': 'text/html' },
    }), prev);
    expect(next).toEqual({ status: 'offline', data: SAMPLE });
  });

  it('401 from our server means signed out, and the last data is dropped', async () => {
    const unauthorized = async () => new Response('{"error":"unauthorized","message":"x"}', { status: 401, headers: OURS });
    expect(await pollState(unauthorized, start)).toEqual({ status: 'signedout', data: null });
    expect(await pollState(unauthorized, { status: 'ok', data: SAMPLE })).toEqual({ status: 'signedout', data: null });
  });
});

describe('sign-in', () => {
  it('the sign-in is a plain link to the server', () => {
    expect(LOGIN_PATH).toBe('/api/op/login');
  });

  it('#login=denied is read from the address', () => {
    expect(loginDenied('#login=denied')).toBe(true);
    expect(loginDenied('login=denied')).toBe(true);
    expect(loginDenied('')).toBe(false);
    expect(loginDenied('#login=ok')).toBe(false);
    expect(loginDenied('#k=denied')).toBe(false);
  });
});

describe('opView', () => {
  it('the example from section 8 gives the link, the iPad links and the health line', () => {
    const view = opView(SAMPLE);
    expect(view.tabletUrl).toBe('https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c');
    expect(view.noLink).toBeNull();
    expect(view.links).toEqual([{ id: LINK_ID, label: 'Booth iPad', url: 'https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c' }]);
    expect(view.health).toBe('Verify mode: replay · not replayed 1 · mismatches 0 · rejected 4 · late 2 · restarts 5');
  });

  it('a state missing a field the panel reads does not count', () => {
    expect(isOpState(SAMPLE)).toBe(true);
    const { settings: _s, ...noSettings } = SAMPLE;
    expect(isOpState(noSettings)).toBe(false);
    expect(isOpState({ ...SAMPLE, packs: [{ packId: 1 }] })).toBe(false);
    expect(isOpState({ ...SAMPLE, hours: [{ label: 'x' }] })).toBe(false);
    expect(isOpState({ ...SAMPLE, tabletUrl: undefined })).toBe(false);
    expect(isOpState({ ...SAMPLE, me: { email: 'a@b.c' } })).toBe(false);
    expect(isOpState({ ...SAMPLE, tabletLinks: [{ id: LINK_ID, label: 'x' }] })).toBe(false);
  });

  it('tabletUrl null (every link revoked) is a valid state that says to create a link', () => {
    const { me: _m, tabletLinks: _l, ...machine } = SAMPLE;
    expect(isOpState(machine)).toBe(true);
    const none = { ...SAMPLE, tabletUrl: null, tabletLinks: [] };
    expect(isOpState(none)).toBe(true);
    expect(opView(none)).toMatchObject({ tabletUrl: null, noLink: NO_ACTIVE_LINK, links: [] });
    expect(NO_ACTIVE_LINK).toBe('No active iPad link — create one below');
  });

  it('a link that is not http or https is not offered', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('http://localhost:5173/tablet/#k=a')).toBe('http://localhost:5173/tablet/#k=a');
    const bad = opView({ ...SAMPLE, tabletUrl: 'javascript:alert(1)', tabletLinks: [{ id: LINK_ID, label: 'x', url: 'javascript:alert(1)' }] });
    expect(bad.tabletUrl).toBeNull();
    expect(bad.noLink).toBe(BAD_LINK);
    expect(bad.links[0].url).toBeNull();
  });
});

describe('source', () => {
  const FORBIDDEN = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser|srcdoc|eval\(|new Function|javascript:|window\.confirm|confirm\(/;
  const src = fileURLToPath(new URL('../src', import.meta.url));

  it('operator/src never writes markup from text (I8)', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    files.push('../index.html');
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(FORBIDDEN.test(readFileSync(join(src, f), 'utf8')), f).toBe(false);
    }
  });
});

describe('commands', () => {
  const FORM: Settings = { eventName: ' Hakaton 2026 ', prizes: 'Kodee', difficulty: 3, packId: 'kotlin', reviveEnabled: true, bankRequired: false };

  it('the settings body has exactly the six settings', () => {
    const body = settingsBody(FORM, 'id-1');
    expect(Object.keys(body.settings)).toEqual(['eventName', 'prizes', 'difficulty', 'packId', 'reviveEnabled', 'bankRequired']);
    expect(body.settings.eventName).toBe('Hakaton 2026');
    expect(body.changeId).toBe('id-1');
  });

  it('checks the limits the server checks', () => {
    expect(settingsProblem(FORM)).toBeNull();
    expect(settingsProblem({ ...FORM, eventName: '  ' })).not.toBeNull();
    expect(settingsProblem({ ...FORM, eventName: 'x'.repeat(61) })).not.toBeNull();
    expect(settingsProblem({ ...FORM, prizes: 'x'.repeat(121) })).not.toBeNull();
    expect(settingsProblem({ ...FORM, difficulty: 0 })).not.toBeNull();
  });

  it('UUID v4 from getRandomValues', () => {
    expect(uuidV4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('the same command keeps its changeId until a final answer; a changed body gets a new one', () => {
    let n = 0;
    const p = new Pending(() => `id-${++n}`);
    expect(p.idFor('/api/op/settings', { a: 1 })).toBe('id-1');
    expect(p.idFor('/api/op/settings', { a: 1 })).toBe('id-1');
    expect(p.idFor('/api/op/settings', { a: 2 })).toBe('id-2');
    p.done();
    expect(p.idFor('/api/op/settings', { a: 2 })).toBe('id-3');
  });

  it('a reset whose answer is lost is retried with the same changeId, and starts only one new event', async () => {
    let n = 0;
    const p = new Pending(() => `reset-${++n}`);
    const sent: string[] = [];
    let call = 0;
    const flaky = async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)).changeId);
      call++;
      if (call === 1) return new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
      if (call === 2) throw new TypeError('network');
      return json({ changeId: sent[sent.length - 1], status: 'reset', epoch: 2 });
    };
    for (const expected of ['retry', 'retry', 'ok']) {
      const r = await sendCommand(flaky, 'POST', '/api/op/reset', { changeId: p.idFor('/api/op/reset', {}) });
      expect(r.kind).toBe(expected);
    }
    expect(new Set(sent)).toEqual(new Set(['reset-1']));
  });

  it('401 means signed out; a 422 with our header is final', async () => {
    expect((await sendCommand(async () => json({ error: 'unauthorized', message: '' }, 401), 'PUT', '/api/op/settings', {})).kind).toBe('unauthorized');
    const r = await sendCommand(async () => json({ error: 'unknown_pack', message: 'x' }, 422), 'PUT', '/api/op/settings', {});
    expect(r).toEqual({ kind: 'rejected', status: 422, error: 'unknown_pack', message: 'x' });
  });

  it('never sends an Authorization header; JSON with the same-origin cookie', async () => {
    let url = '';
    let init: RequestInit | undefined;
    await sendCommand(async (u, i) => {
      url = u;
      init = i;
      return json({});
    }, 'POST', '/api/op/reset', { changeId: 'x' });
    const headers = new Headers(init?.headers);
    expect(url).toBe('/api/op/reset');
    expect(headers.has('Authorization')).toBe(false);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.body).toBe('{"changeId":"x"}');
  });

  it('sign-out, admins and links: the answers the panel acts on', async () => {
    expect(await sendCommand(async () => json({}), 'POST', '/api/op/logout', {})).toEqual({ kind: 'ok', body: {} });
    expect(await sendCommand(async () => json({ email: 'a@b.rs', owner: false }), 'POST', '/api/op/admins', { email: 'a@b.rs' }))
      .toEqual({ kind: 'ok', body: { email: 'a@b.rs', owner: false } });
    expect(await sendCommand(async () => json({ error: 'invalid', message: '' }, 400), 'POST', '/api/op/admins', { email: 'x' }))
      .toMatchObject({ kind: 'rejected', status: 400, error: 'invalid' });
    expect(await sendCommand(async () => json({ error: 'owner', message: '' }, 409), 'POST', '/api/op/admins/remove', { email: 'o@b.rs' }))
      .toMatchObject({ kind: 'rejected', status: 409, error: 'owner' });
    expect(await sendCommand(async () => json({ error: 'not_found', message: '' }, 404), 'POST', '/api/op/links/revoke', { id: LINK_ID }))
      .toMatchObject({ kind: 'rejected', status: 404 });
  });

  it('checks the admin email and the link label before sending', () => {
    expect(adminEmailProblem('ana@example.com')).toBeNull();
    expect(adminEmailProblem(' ana@example.com ')).toBeNull();
    expect(adminEmailProblem('')).not.toBeNull();
    expect(adminEmailProblem('ana')).not.toBeNull();
    expect(adminEmailProblem('a b@example.com')).not.toBeNull();
    expect(adminEmailProblem(`${'a'.repeat(250)}@b.rs`)).not.toBeNull();
    expect(linkLabelProblem('Booth iPad')).toBeNull();
    expect(linkLabelProblem('  ')).not.toBeNull();
    expect(linkLabelProblem('x'.repeat(41))).not.toBeNull();
    expect(linkLabelProblem('x'.repeat(40))).toBeNull();
  });
});

describe('players', () => {
  const list = [
    { playerId: 'a', nick: 'Mika', hidden: false, runs: 9, best: { height: 1290, verify: 'replay' } },
    { playerId: 'b', nick: 'Kodee-4821', hidden: true, runs: 1, best: null },
  ];

  it('search is case-insensitive and keeps the order', () => {
    expect(filterPlayers(list, 'kodee').map((p) => p.playerId)).toEqual(['b']);
    expect(filterPlayers(list, '  ').map((p) => p.playerId)).toEqual(['a', 'b']);
  });

  it('an answer without our header, or with a wrong field, does not count', async () => {
    expect(await fetchPlayers(async () => new Response('{}', { status: 200 }))).toBeNull();
    expect(await fetchPlayers(async () => json({ players: [{ playerId: 1 }] }))).toBeNull();
    expect(await fetchPlayers(async () => json({ error: 'unauthorized' }, 401))).toBe('unauthorized');
    const ok = await fetchPlayers(async () => json({ players: [{ playerId: 'a', nick: 'Mika', hidden: false, runs: 9, best: { height: 1290, verify: 'replay' }, bestReplay: 1290 }] }));
    expect(ok).toEqual([list[0]]);
  });

  it('never sends an Authorization header', async () => {
    let init: RequestInit | undefined;
    await fetchPlayers(async (_u, i) => {
      init = i;
      return json({ players: [] });
    });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });
});

describe('admins', () => {
  const ADMINS: OpAdmin[] = [
    { email: 'owner@example.com', owner: true, signedIn: true },
    { email: 'ana@example.com', owner: false, signedIn: false },
  ];

  it('GET /api/op/admins is checked field by field, without an Authorization header', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const ok = await fetchAdmins(async (u, i) => {
      url = u;
      init = i;
      return json({ admins: ADMINS });
    });
    expect(url).toBe('/api/op/admins');
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    expect(ok).toEqual(ADMINS);
    expect(await fetchAdmins(async () => json({ admins: [{ email: 'x' }] }))).toBeNull();
    expect(await fetchAdmins(async () => new Response(JSON.stringify({ admins: ADMINS }), { status: 200 }))).toBeNull();
    expect(await fetchAdmins(async () => json({ error: 'unauthorized' }, 401))).toBe('unauthorized');
  });
});

describe('panel', () => {
  function panel() {
    const root = new FakeEl('div');
    const p = buildPanel(fakeDoc as unknown as Document, root as unknown as HTMLElement);
    return { root, p };
  }

  it('signed out: only the sign-in link to /api/op/login, nothing from the session', () => {
    const { root, p } = panel();
    p.render({ status: 'ok', data: SAMPLE });
    p.renderLinks(opView(SAMPLE).links, () => {});
    p.render({ status: 'signedout', data: null });
    const signIn = visibleByText(root, 'a', 'Sign in with Google');
    expect(signIn.length).toBe(1);
    expect(signIn[0].href).toBe('/api/op/login');
    const text = visibleText(root);
    expect(text).toContain('Not signed in');
    expect(text).not.toContain('Sign out');
    expect(text).not.toContain('SAVE SETTINGS');
    // Review 07, R3: no display key anywhere in the page, hidden or not.
    expect(root.all().some((e) => e.href.includes('#k=') || e.textContent.includes('#k='))).toBe(false);
    expect(root.textContent).not.toContain('owner@example.com');
  });

  it('connecting: no sign-in link yet', () => {
    const { root, p } = panel();
    p.render({ status: 'connecting', data: null });
    expect(visibleByText(root, 'a', 'Sign in with Google').length).toBe(0);
    expect(visibleText(root)).toContain('Connecting…');
  });

  it('signed in: the email, the owner mark and Sign out; no sign-in link', () => {
    const { root, p } = panel();
    p.render({ status: 'ok', data: SAMPLE });
    const text = visibleText(root);
    expect(text).toContain('owner@example.com');
    expect(visibleByText(root, 'button', 'Sign out').length).toBe(1);
    expect(visibleByText(root, 'a', 'Sign in with Google').length).toBe(0);
    p.render({ status: 'ok', data: { ...SAMPLE, me: { email: 'ana@example.com', owner: false } } });
    expect(visibleText(root)).toContain('ana@example.com');
    expect(visibleByText(root, 'i', 'owner').length).toBe(0);
  });

  it('admins: owner and signed-in marks; Remove for every admin but the owner', () => {
    const { root, p } = panel();
    p.render({ status: 'ok', data: SAMPLE });
    const removed: string[] = [];
    p.renderAdmins([
      { email: 'owner@example.com', owner: true, signedIn: true },
      { email: 'ana@example.com', owner: false, signedIn: false },
      { email: 'mika@example.com', owner: false, signedIn: true },
    ], (a) => removed.push(a.email));
    const rows = root.all().filter((e) => e.className.split(' ').includes('op-admin'));
    expect(rows.length).toBe(3);
    const removeIn = (row: FakeEl) => row.all().filter((e) => e.tagName === 'button' && e.textContent === 'Remove');
    expect(removeIn(rows[0]).length).toBe(0);
    expect(removeIn(rows[1]).length).toBe(1);
    expect(visibleText(rows[0])).toContain('owner');
    expect(visibleText(rows[0])).toContain('signed in');
    expect(visibleText(rows[1])).not.toContain('signed in');
    expect(visibleText(rows[2])).toContain('signed in');
    removeIn(rows[2])[0].click();
    expect(removed).toEqual(['mika@example.com']);
    expect(visibleByText(root, 'button', 'Add').length).toBe(1);
  });

  it('iPad links: label, address and Revoke per link', () => {
    const { root, p } = panel();
    p.render({ status: 'ok', data: SAMPLE });
    const revoked: string[] = [];
    p.renderLinks(opView(SAMPLE).links, (l) => revoked.push(l.id));
    const row = root.all().find((e) => e.className.split(' ').includes('op-link'))!;
    expect(visibleText(row)).toContain('Booth iPad');
    const a = row.all().find((e) => e.tagName === 'a')!;
    expect(a.href).toBe('https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c');
    expect(a.rel).toContain('noopener');
    row.all().find((e) => e.tagName === 'button' && e.textContent === 'Revoke')!.click();
    expect(revoked).toEqual([LINK_ID]);
    expect(visibleByText(root, 'button', 'New link').length).toBe(1);
  });

  it('tabletUrl null: no booth screen link, and a note to create one', () => {
    const { root, p } = panel();
    p.render({ status: 'ok', data: { ...SAMPLE, tabletUrl: null, tabletLinks: [] } });
    p.renderLinks([], () => {});
    expect(visibleByText(root, 'a', 'Open booth screen').length).toBe(0);
    expect(visibleText(root)).toContain('No active iPad link — create one below');
    expect(visibleText(root)).toContain('No iPad links.');
    p.render({ status: 'ok', data: SAMPLE });
    expect(visibleByText(root, 'a', 'Open booth screen')[0].href).toBe(SAMPLE.tabletUrl);
    expect(visibleText(root)).not.toContain('No active iPad link');
  });

  it('server text goes in as text (I8)', () => {
    const { root, p } = panel();
    const bad = '<img src=x onerror=alert(1)>';
    p.render({ status: 'ok', data: { ...SAMPLE, me: { email: bad, owner: false }, tabletLinks: [{ id: LINK_ID, label: bad, url: 'https://x.test/#k=1' }] } });
    p.renderLinks([{ id: LINK_ID, label: bad, url: null }], () => {});
    p.renderAdmins([{ email: bad, owner: false, signedIn: false }], () => {});
    expect(root.all().filter((e) => e.children.length === 0 && e.textContent === bad).length).toBe(3);
    expect(root.all().some((e) => e.tagName === 'img')).toBe(false);
  });
});
