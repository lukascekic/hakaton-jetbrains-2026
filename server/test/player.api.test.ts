// Nick change, positions for the tower, and the P2 fault switch that cuts the
// reply after the event is written (ugovor, sections 2, 5 and 12).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { RoundResponse } from '@hakaton/contract';
import { buildApp } from '../src/app';
import { DEV_OPERATOR_KEY, DEV_OWNER_EMAIL, readEnv } from '../src/env';
import { EventStore } from '../src/store';

const HOUR = 495922;
const dirs: string[] = [];
const stores: EventStore[] = [];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  for (const s of stores.splice(0)) {
    try { s.close(); } catch { /* already closed */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Clock { t: number }
function makeApp(extra: Record<string, string> = {}, clock: Clock = { t: HOUR * 3_600_000 + 60_000 }) {
  const dir = mkdtempSync(join(tmpdir(), 'hakaton-player-'));
  dirs.push(dir);
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example', ...extra });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  return { app: buildApp({ env, store, now: () => clock.t }), store, env, clock };
}
type Made = ReturnType<typeof makeApp>;

const post = (m: Made, url: string, body: unknown) => m.app.fastify.inject({
  method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body),
});
const tablet = async (m: Made) => (await m.app.fastify.inject({ method: 'GET', url: '/api/tablet', headers: { 'x-display-key': m.app.access.keyFor(m.app.access.links()[0]!.id) } })).json();

describe('nick change', () => {
  it('saves the new nick, which the next round reports', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    const change = { changeId: randomUUID(), playerId, nick: 'Mika' };
    const res = await post(m, '/api/player', change);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ changeId: change.changeId, status: 'saved' });
    const round = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
    expect(round.nick).toBe('Mika');
  });

  it('counts two changes in the order they arrive; a repeated one changes nothing', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    const first = { changeId: randomUUID(), playerId, nick: 'Prvi' };
    await post(m, '/api/player', first);
    await post(m, '/api/player', { changeId: randomUUID(), playerId, nick: 'Drugi' });
    const again = await post(m, '/api/player', first);
    expect(again.json()).toEqual({ changeId: first.changeId, status: 'saved' });
    expect(m.app.state.nicks.get(playerId)).toBe('Drugi');
    expect(m.store.readAll().filter((e) => e.type === 'player_named')).toHaveLength(2);
    const other = await post(m, '/api/player', { ...first, nick: 'Treci' });
    expect(other.statusCode).toBe(409);
  });

  it('refuses a nick outside the allowed letters', async () => {
    const m = makeApp();
    const res = await post(m, '/api/player', { changeId: randomUUID(), playerId: randomUUID(), nick: '<b>x</b>' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid');
  });
});

describe('positions for the tower', () => {
  it('shows a position for 6 s, one a second per player, and counts who is playing', async () => {
    const m = makeApp();
    const a = randomUUID();
    const v0 = (await tablet(m)).v;
    expect((await post(m, '/api/pos', { playerId: a, nick: 'Mika', hour: HOUR, height: 412 })).statusCode).toBe(204);
    const soon = await post(m, '/api/pos', { playerId: a, nick: 'Mika', hour: HOUR, height: 420 });
    expect(soon.statusCode).toBe(429);
    m.clock.t += 1000;
    await post(m, '/api/pos', { playerId: randomUUID(), nick: 'Jana', hour: HOUR, height: 900 });

    const t1 = await tablet(m);
    expect(t1.tower).toEqual([{ nick: 'Jana', height: 900 }, { nick: 'Mika', height: 412 }]);
    expect(t1.stats.playingNow).toBe(2);
    expect(t1.v).toBeGreaterThan(v0);
    const op = (await m.app.fastify.inject({ method: 'GET', url: '/api/op/state', headers: { authorization: `Bearer ${DEV_OPERATOR_KEY}` } })).json();
    expect(op.stats.playingNow).toBe(2);

    m.clock.t += 5000; // Mika's position is now 6 s old
    const t2 = await tablet(m);
    expect(t2.tower).toEqual([{ nick: 'Jana', height: 900 }]);
    expect(t2.v).toBeGreaterThan(t1.v);
    expect(m.store.readAll().some((e) => e.type.includes('pos'))).toBe(false); // never stored
  });
});

describe('P2 fault switch: FAULT_DROP_AFTER_COMMIT', () => {
  it('writes the event, cuts the reply, and the same request sent again gets the stored outcome', async () => {
    const m = makeApp({ FAULT_DROP_AFTER_COMMIT: '1' });
    const address = await m.app.fastify.listen({ port: 0, host: '127.0.0.1' });
    closers.push(() => m.app.fastify.close());
    const change = { changeId: randomUUID(), playerId: randomUUID(), nick: 'Mika' };
    const send = () => fetch(`${address}/api/player`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) });

    await expect(send()).rejects.toThrow();
    expect(m.store.readAll().filter((e) => e.type === 'player_named')).toHaveLength(1);
    // The stored outcome is returned before any write, so even with the switch on the retry is answered.
    const again = await send();
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ changeId: change.changeId, status: 'saved' });
    expect(m.store.readAll().filter((e) => e.type === 'player_named')).toHaveLength(1);
  });

  it('refuses to start in production with a fault switch set', () => {
    expect(() => readEnv({
      NODE_ENV: 'production', OPERATOR_KEY: 'x'.repeat(20), EVENT_SECRET: 'y'.repeat(40), PUBLIC_URL: 'https://game.example', GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'example-google-secret', OWNER_EMAIL: 'owner@gmail.com', FAULT_DROP_AFTER_COMMIT: '0.3',
    })).toThrow(/FAULT_/);
  });
});

describe('service worker', () => {
  it('is served with no-cache, keeps the game page and the built assets, and is named by the version', async () => {
    const { serviceWorkerSource } = await import('../src/routes/sw');
    const pages = new Map([
      ['/', { body: Buffer.from(''), type: 'text/html', cache: 'no-cache' }],
      ['/tablet/', { body: Buffer.from(''), type: 'text/html', cache: 'no-cache' }],
      ['/assets/game-abc.js', { body: Buffer.from(''), type: 'text/javascript', cache: 'immutable' }],
    ]);
    const src = serviceWorkerSource('93daa82', pages);
    expect(src).toContain('const CACHE = "game-93daa82";');
    expect(src).toContain('const KEEP = ["/","/assets/game-abc.js"];');
    expect(src).not.toContain('/tablet/"');
    expect(src).not.toMatch(/\/api/);

    const m = makeApp({ APP_VERSION: 'v-test' });
    for (const url of ['/sw', '/sw.js']) {
      const r = await m.app.fastify.inject({ method: 'GET', url });
      expect(r.statusCode, url).toBe(200);
      expect(r.headers['cache-control'], url).toBe('no-cache');
    }
    const res = await m.app.fastify.inject({ method: 'GET', url: '/sw' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/javascript');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.body).toContain('game-v-test');
  });
});

describe('review 06, finding B4: the startup log never shows a key set from the environment', () => {
  it('shows the development sign-in, and hides configured keys (task 10: no key is ever printed)', async () => {
    const { startupLines } = await import('../src/env');
    const dev = readEnv({ PUBLIC_URL: 'http://localhost:8080' });
    const devText = startupLines(dev, 'http://localhost:8080/tablet/#k=devbooth').join('\n');
    expect(devText).toContain('/api/op/dev-login');
    expect(devText).not.toContain(dev.operatorKey);
    const set = readEnv({ PUBLIC_URL: 'http://localhost:8080', OPERATOR_KEY: 'op-secret-123456789', EVENT_SECRET: 'event-secret-that-is-long-enough-123', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'example-google-secret-value' });
    const text = startupLines(set, 'http://localhost:8080/tablet/#k=secretbooth').join('\n');
    expect(text).not.toContain('op-secret-123456789');
    expect(text).not.toContain('example-google-secret-value');
    expect(text).not.toContain('secretbooth');
    expect(text).not.toContain('dev-login');
    expect(text).toContain('/operator/');
  });
});

describe('review 06, findings A7 (position introduces the player) and C2 (failure after the write)', () => {
  it('A7: the first position names the player once; later positions and runs do not rename', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    await post(m, '/api/pos', { playerId, nick: 'Prvi', hour: HOUR, height: 10 });
    m.clock.t += 2000;
    await post(m, '/api/pos', { playerId, nick: 'Drugi', hour: HOUR, height: 20 });
    const round = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
    expect(round.nick).toBe('Prvi');
    expect(m.store.readAll().filter((e) => e.type === 'player_named')).toHaveLength(1);
    // The player is known to the panel, so the operator can hide this nick.
    const hide = await m.app.fastify.inject({ method: 'POST', url: '/api/op/hide', headers: { 'content-type': 'application/json', cookie: `op_session=${m.app.access.newSession(DEV_OWNER_EMAIL, m.clock.t)}`, origin: 'https://game.example' }, payload: JSON.stringify({ changeId: randomUUID(), playerId, hidden: true }) });
    expect(hide.statusCode).toBe(200);
  });

  it('C2: an exception from the store after the write goes to onApplyError', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hakaton-c2-'));
    dirs.push(dir);
    const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
    const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir });
    // The hook after the COMMIT throws, as in the reviewer's probe.
    const store = new EventStore(join(dir, 'events.sqlite'), (e) => { if (e.type === 'player_named') throw new Error('after commit'); });
    stores.push(store);
    const seen: string[] = [];
    const app = buildApp({ env, store, now: () => 1_000_000, onApplyError: (_err, e) => { seen.push(e.type); } });
    const res = await app.fastify.inject({ method: 'POST', url: '/api/player', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ changeId: randomUUID(), playerId: randomUUID(), nick: 'Ime' }) });
    expect(res.statusCode).toBe(503);
    expect(seen).toEqual(['player_named']);
    // The event is on disk: after the restart that onApplyError stands for, the state has it.
    expect(store.readAll().filter((e) => e.type === 'player_named')).toHaveLength(1);
  });
});
