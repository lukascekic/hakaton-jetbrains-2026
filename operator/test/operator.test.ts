import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { OpStateResponse } from '@hakaton/contract';
import { classify, opView, pollState, safeHttpUrl, type OpState } from '../src/logic';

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
  it('the example from section 8 gives the link and the server lines', () => {
    const view = opView(SAMPLE);
    expect(view.tabletUrl).toBe('https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c');
    expect(view.lines).toEqual([
      ['Verzija simulacije', '1'],
      ['Verzija ugovora', '1'],
      ['Događaji', '2210'],
      ['Restarti', '5'],
      ['Neslaganja (mismatches)', '0'],
    ]);
  });

  it('a link that is not http or https is not offered', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('http://localhost:5173/tablet/#k=a')).toBe('http://localhost:5173/tablet/#k=a');
    expect(opView({ ...SAMPLE, tabletUrl: 'javascript:alert(1)' }).tabletUrl).toBeNull();
  });
});

describe('source', () => {
  const FORBIDDEN = /innerHTML|outerHTML|insertAdjacentHTML|document\.write/;
  const src = fileURLToPath(new URL('../src', import.meta.url));

  it('operator/src never writes markup from text (I8)', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(FORBIDDEN.test(readFileSync(join(src, f), 'utf8')), f).toBe(false);
    }
  });
});
