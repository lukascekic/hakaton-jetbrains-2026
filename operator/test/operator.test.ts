import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { OpStateResponse } from '@hakaton/contract';
import { classify, isOpState, opView, pollState, safeHttpUrl, type OpState } from '../src/logic';
import { fetchPlayers, filterPlayers, Pending, sendCommand, settingsBody, settingsProblem, uuidV4, type Settings } from '../src/command';

// The example from docs/ugovor.md, section 8.
const SAMPLE: OpStateResponse = {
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

  it('sends the operator key as a bearer header, never in the address', async () => {
    let url = '';
    let sent: Headers | undefined;
    const next = await pollState(async (input, init) => {
      url = String(input);
      sent = new Headers(init?.headers);
      return new Response(JSON.stringify(SAMPLE), { status: 200, headers: OURS });
    }, 'secret-op', start);
    expect(sent?.get('Authorization')).toBe('Bearer secret-op');
    expect(url).toBe('/api/op/state');
    expect(url).not.toContain('secret-op');
    expect(next).toEqual({ status: 'ok', data: SAMPLE });
  });

  it('502 with HTML and no contract header is "no connection" and the last data stays', async () => {
    const prev: OpState = { status: 'ok', data: SAMPLE };
    const next = await pollState(async () => new Response('<html>502</html>', {
      status: 502, headers: { 'Content-Type': 'text/html' },
    }), 'k', prev);
    expect(next).toEqual({ status: 'offline', data: SAMPLE });
  });

  it('401 from our server says the key is not valid', async () => {
    const next = await pollState(async () => new Response('{"error":"unauthorized","message":"x"}', { status: 401, headers: OURS }), 'k', start);
    expect(next).toEqual({ status: 'unauthorized', data: null });
  });
});

describe('opView', () => {
  it('the example from section 8 gives the link and the health line', () => {
    const view = opView(SAMPLE);
    expect(view.tabletUrl).toBe('https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c');
    expect(view.health).toBe('Verify mode: replay · not replayed 1 · mismatches 0 · rejected 4 · late 2 · restarts 5');
  });

  it('a state missing a field the panel reads does not count', () => {
    expect(isOpState(SAMPLE)).toBe(true);
    const { settings: _s, ...noSettings } = SAMPLE;
    expect(isOpState(noSettings)).toBe(false);
    expect(isOpState({ ...SAMPLE, packs: [{ packId: 1 }] })).toBe(false);
    expect(isOpState({ ...SAMPLE, hours: [{ label: 'x' }] })).toBe(false);
  });

  it('a link that is not http or https is not offered', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('http://localhost:5173/tablet/#k=a')).toBe('http://localhost:5173/tablet/#k=a');
    expect(opView({ ...SAMPLE, tabletUrl: 'javascript:alert(1)' }).tabletUrl).toBeNull();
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
      const r = await sendCommand(flaky, 'k', 'POST', '/api/op/reset', { changeId: p.idFor('/api/op/reset', {}) });
      expect(r.kind).toBe(expected);
    }
    expect(new Set(sent)).toEqual(new Set(['reset-1']));
  });

  it('401 asks for the key; a 422 with our header is final', async () => {
    expect((await sendCommand(async () => json({ error: 'unauthorized', message: '' }, 401), 'k', 'PUT', '/api/op/settings', {})).kind).toBe('unauthorized');
    const r = await sendCommand(async () => json({ error: 'unknown_pack', message: 'x' }, 422), 'k', 'PUT', '/api/op/settings', {});
    expect(r).toEqual({ kind: 'rejected', status: 422, error: 'unknown_pack', message: 'x' });
  });

  it('sends the key only in the Authorization header', async () => {
    let url = '';
    let auth: string | null = null;
    await sendCommand(async (u, init) => {
      url = u;
      auth = new Headers(init?.headers).get('Authorization');
      return json({});
    }, 'secret-op-key', 'POST', '/api/op/reset', { changeId: 'x' });
    expect(url).toBe('/api/op/reset');
    expect(auth).toBe('Bearer secret-op-key');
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
    expect(await fetchPlayers(async () => new Response('{}', { status: 200 }), 'k')).toBeNull();
    expect(await fetchPlayers(async () => json({ players: [{ playerId: 1 }] }), 'k')).toBeNull();
    expect(await fetchPlayers(async () => json({ error: 'unauthorized' }, 401), 'k')).toBe('unauthorized');
    const ok = await fetchPlayers(async () => json({ players: [{ playerId: 'a', nick: 'Mika', hidden: false, runs: 9, best: { height: 1290, verify: 'replay' }, bestReplay: 1290 }] }), 'k');
    expect(ok).toEqual([list[0]]);
  });
});
