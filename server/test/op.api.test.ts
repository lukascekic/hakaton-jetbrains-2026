// Operator paths through app.fastify.inject (ugovor, sections 8 and 12;
// task 06, criteria 4 and 9).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { RoundResponse, RunRequest } from '@hakaton/contract';
import { replay, shapeOf } from '@hakaton/sim';
import { botRun } from '../../sim/test/bot';
import { buildApp } from '../src/app';
import { DEV_OWNER_EMAIL, readEnv } from '../src/env';
import { BANK_READY, REVIVE_READY } from '../src/hall/features';
import { DEFAULT_SETTINGS } from '../src/state';
import { EventStore } from '../src/store';

const HOUR = 495922;
const dirs: string[] = [];
const stores: EventStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) {
    try { s.close(); } catch { /* already closed */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Clock { t: number }
function makeApp(dir?: string, clock: Clock = { t: HOUR * 3_600_000 + 60_000 }) {
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'hakaton-op-'));
    dirs.push(dir);
  }
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example' });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  return { app: buildApp({ env, store, now: () => clock.t }), store, env, clock, dir };
}
type Made = ReturnType<typeof makeApp>;

/** An admin sign-in (task 10) unless a key is given: null sends nothing, a string is sent as Bearer. */
const ADMIN = 'admin-sign-in';
const auth = (m: Made, key: string | null) => key === null ? {}
  : key === ADMIN ? { cookie: `op_session=${m.app.access.newSession(DEV_OWNER_EMAIL, m.clock.t)}`, origin: 'https://game.example' }
    : { authorization: `Bearer ${key}` };
const op = (m: Made, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, key: string | null = ADMIN) =>
  m.app.fastify.inject({
    method, url, headers: { ...auth(m, key), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const opState = async (m: Made) => (await op(m, 'GET', '/api/op/state')).json();
const tablet = async (m: Made) => (await m.app.fastify.inject({ method: 'GET', url: '/api/tablet', headers: { 'x-display-key': m.app.access.keyFor(m.app.access.links()[0]!.id) } })).json();

/** One run played by the deterministic bot on the round the server issued. */
async function playRun(m: Made, playerId: string, nick: string, maxSteps = 3000) {
  const res = await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` });
  const r = res.json() as RoundResponse;
  const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  const shape = shapeOf(m.app.packs.get('kotlin')!.json);
  const { inputs, steps } = botRun(ref, shape, r.config.sim, maxSteps);
  const end = replay(ref, shape, r.config.sim, inputs, steps, false);
  const body: RunRequest = {
    runId: randomUUID(), playerId, nick, round: r.round, steps,
    inputs: inputs.map((x) => [x[0], x[1], x[2]] as [number, number, number]),
    claim: { height: end.height, hash: end.hash },
  };
  const out = await m.app.fastify.inject({ method: 'POST', url: '/api/run', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  expect(out.statusCode).toBe(200);
  m.clock.t += 6000; // past the one-run-in-5-s limit
  return out.json();
}

const settings = (over: Partial<typeof DEFAULT_SETTINGS> = {}) => ({ changeId: randomUUID(), settings: { ...DEFAULT_SETTINGS, ...over } });

describe('operator key', () => {
  it('guards every operator path, also for an action accepted before', async () => {
    const m = makeApp();
    const change = settings({ difficulty: 3 });
    expect((await op(m, 'PUT', '/api/op/settings', change)).statusCode).toBe(200);
    const paths: [('GET' | 'POST' | 'PUT'), string, unknown][] = [
      ['PUT', '/api/op/settings', change], // accepted before: still 401 without the key
      ['POST', '/api/op/reset', { changeId: randomUUID() }],
      ['POST', '/api/op/hide', { changeId: randomUUID(), playerId: randomUUID(), hidden: true }],
      ['GET', '/api/op/players', undefined],
      ['GET', '/api/op/export', undefined],
    ];
    for (const [method, url, body] of paths) {
      for (const key of [null, 'wrong-key']) {
        const res = await op(m, method, url, body, key);
        expect(res.statusCode, `${method} ${url} with ${key}`).toBe(401);
        expect(res.json().error).toBe('unauthorized');
        expect(res.headers['cache-control']).toBe('no-store');
      }
    }
    expect(m.store.readAll().filter((e) => e.type === 'event_reset')).toHaveLength(0);
  });
});

describe('settings', () => {
  it('change the next round without a restart, and stay after one', async () => {
    const m = makeApp();
    const change = settings({ difficulty: 3, eventName: 'JetBrains booth' });
    const res = await op(m, 'PUT', '/api/op/settings', change);
    expect(res.statusCode).toBe(200);
    const out = res.json();
    expect(out.settings).toMatchObject({ difficulty: 3, eventName: 'JetBrains booth' });
    const round = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${randomUUID()}` })).json() as RoundResponse;
    expect(round.config.difficulty).toBe(3);
    expect(round.round.configHash).toBe(out.configHash);
    expect((await opState(m)).settings.eventName).toBe('JetBrains booth');

    m.store.close();
    const m2 = makeApp(m.dir, m.clock);
    expect((await opState(m2)).settings).toEqual(out.settings);
  });

  it('refuse an unknown pack and a wrong shape', async () => {
    const m = makeApp();
    const unknown = await op(m, 'PUT', '/api/op/settings', settings({ packId: 'no-such-pack' }));
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error).toBe('unknown_pack');
    const bad = await op(m, 'PUT', '/api/op/settings', { changeId: randomUUID(), settings: { ...DEFAULT_SETTINGS, difficulty: 4 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('invalid');
    expect(m.store.readAll().filter((e) => e.type === 'settings_changed')).toHaveLength(0);
  });

  it('keep a feature switched off while its switch in features.ts is off, and say so (plan decision 12)', async () => {
    const m = makeApp();
    const want = { reviveEnabled: REVIVE_READY, bankRequired: BANK_READY };
    const res = await op(m, 'PUT', '/api/op/settings', settings({ reviveEnabled: true, bankRequired: true }));
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toMatchObject(want);
    expect((await opState(m)).settings).toMatchObject(want);
    const round = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${randomUUID()}` })).json() as RoundResponse;
    expect(round.config).toMatchObject(want);
    // Asking for off is always off.
    await op(m, 'PUT', '/api/op/settings', settings({ reviveEnabled: false, bankRequired: false }));
    expect((await opState(m)).settings).toMatchObject({ reviveEnabled: false, bankRequired: false });
  });

  it('answer a repeated change with the first outcome, and another body with 409', async () => {
    const m = makeApp();
    const change = settings({ difficulty: 1 });
    const first = await op(m, 'PUT', '/api/op/settings', change);
    const again = await op(m, 'PUT', '/api/op/settings', change);
    expect(again.json()).toEqual(first.json());
    expect(m.store.readAll().filter((e) => e.type === 'settings_changed')).toHaveLength(1);
    const other = await op(m, 'PUT', '/api/op/settings', { ...change, settings: { ...change.settings, difficulty: 2 } });
    expect(other.statusCode).toBe(409);
  });
});

describe('event reset', () => {
  it('starts a new event: tables and statistics from zero, nothing deleted, done once', async () => {
    const m = makeApp();
    await playRun(m, randomUUID(), 'Mika');
    expect((await opState(m)).stats.runsTotal).toBe(1);
    const eventsBefore = m.store.readAll().length;

    const reset = { changeId: randomUUID() };
    const res = await op(m, 'POST', '/api/op/reset', reset);
    expect(res.json()).toEqual({ changeId: reset.changeId, status: 'reset', epoch: 2 });
    const again = await op(m, 'POST', '/api/op/reset', reset);
    expect(again.json()).toEqual(res.json());
    expect(m.store.readAll().filter((e) => e.type === 'event_reset')).toHaveLength(1);
    expect(m.store.readAll().length).toBeGreaterThan(eventsBefore);

    const state = await opState(m);
    expect(state.server.epoch).toBe(2);
    expect(state.stats.runsTotal).toBe(0);
    expect((await tablet(m)).table).toEqual([]);
    expect((await op(m, 'GET', '/api/op/players')).json().players).toEqual([]);
  });

  it('keeps a run of the old event, sent after the reset, off the new table', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    const r = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
    await op(m, 'POST', '/api/op/reset', { changeId: randomUUID() });
    const shape = shapeOf(m.app.packs.get('kotlin')!.json);
    const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
    const { inputs, steps } = botRun(ref, shape, r.config.sim, 2000);
    const end = replay(ref, shape, r.config.sim, inputs, steps, false);
    const out = await m.app.fastify.inject({
      method: 'POST', url: '/api/run', headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ runId: randomUUID(), playerId, nick: 'Stari', round: r.round, steps, inputs, claim: { height: end.height, hash: end.hash } }),
    });
    expect(out.statusCode).toBe(200);
    expect(out.json()).toMatchObject({ onTable: false, why: 'old_event', epoch: 1 });
    expect((await tablet(m)).table).toEqual([]);
  });
});

describe('hiding a player', () => {
  it('takes the player off the table and the iPad, follows the player, and can be undone', async () => {
    const m = makeApp();
    const mika = randomUUID();
    await playRun(m, mika, 'Mika');
    await playRun(m, randomUUID(), 'Jana');
    expect((await tablet(m)).table.map((r: { nick: string }) => r.nick).sort()).toEqual(['Jana', 'Mika']);

    const hide = await op(m, 'POST', '/api/op/hide', { changeId: randomUUID(), playerId: mika, hidden: true });
    expect(hide.json()).toMatchObject({ playerId: mika, hidden: true });
    expect((await tablet(m)).table.map((r: { nick: string }) => r.nick)).toEqual(['Jana']);
    const players = (await op(m, 'GET', '/api/op/players')).json().players;
    expect(players.find((p: { playerId: string }) => p.playerId === mika).hidden).toBe(true);

    await op(m, 'POST', '/api/op/hide', { changeId: randomUUID(), playerId: mika, hidden: false });
    expect((await tablet(m)).table).toHaveLength(2);
  });

  it('answers 404 for a player the server does not know', async () => {
    const m = makeApp();
    const res = await op(m, 'POST', '/api/op/hide', { changeId: randomUUID(), playerId: randomUUID(), hidden: true });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('not_found');
  });
});

describe('player list', () => {
  it('gives each player of the event with runs, best and best replayed', async () => {
    const m = makeApp();
    const mika = randomUUID();
    const first = await playRun(m, mika, 'Mika', 1500);
    const second = await playRun(m, mika, 'Mika', 3000);
    const players = (await op(m, 'GET', '/api/op/players')).json().players;
    const best = Math.max(first.height, second.height);
    expect(players).toEqual([{ playerId: mika, nick: 'Mika', hidden: false, runs: 2, best: { height: best, verify: 'replay' }, bestReplay: best }]);
  });
});

describe('export', () => {
  it('gives every event as one JSON line, in id order, the same table an independent reader needs', async () => {
    const m = makeApp();
    const empty = await op(m, 'GET', '/api/op/export');
    expect(empty.headers['content-type']).toContain('application/x-ndjson');

    await playRun(m, randomUUID(), 'Mika');
    await op(m, 'PUT', '/api/op/settings', settings({ difficulty: 3 }));
    const res = await op(m, 'GET', '/api/op/export');
    expect(res.statusCode).toBe(200);
    expect(res.body.endsWith('\n')).toBe(true);
    const rows = res.body.trimEnd().split('\n').map((line) => JSON.parse(line));
    expect(rows.map((r) => r.id)).toEqual(m.store.readAll().map((e) => e.id));
    expect(Object.keys(rows[0])).toEqual(['id', 'ts', 'type', 'key', 'epoch', 'body', 'outcome']);
    const run = rows.find((r) => r.type === 'run_accepted');
    expect(run.key).toMatch(/^run:/);
    expect(run.outcome.status).toBe(200);
  });

  it('is an empty body on an empty table', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hakaton-op-'));
    dirs.push(dir);
    const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
    const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir });
    const store = new EventStore(join(dir, 'events.sqlite'));
    stores.push(store);
    // buildApp writes nothing by itself, so the table stays empty until a request writes.
    const app = buildApp({ env, store, now: () => 1_000_000 });
    // The check tools read the export with OPERATOR_KEY (read-only, task 10).
    const res = await app.fastify.inject({ method: 'GET', url: '/api/op/export', headers: { authorization: `Bearer ${env.operatorKey}` } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('');
  });
});

describe('hour boundary', () => {
  it('writes hour_final before a run stamped at the boundary', async () => {
    const m = makeApp();
    await playRun(m, randomUUID(), 'Mika'); // the hour has a run, so it gets a winner record
    const playerId = randomUUID();
    const r = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
    const shape = shapeOf(m.app.packs.get('kotlin')!.json);
    const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
    const { inputs, steps } = botRun(ref, shape, r.config.sim, 1500);
    const end = replay(ref, shape, r.config.sim, inputs, steps, false);
    const body = { runId: randomUUID(), playerId, nick: 'Kasni', round: r.round, steps, inputs, claim: { height: end.height, hash: end.hash } };

    // The run arrives exactly at the boundary; its handler reads the clock once (task 04 review, and challenge finding 3).
    const boundary = (HOUR + 1) * 3_600_000 + 120_000;
    m.clock.t = boundary;
    const res = await m.app.fastify.inject({ method: 'POST', url: '/api/run', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    expect(res.json()).toMatchObject({ why: 'late', onTable: false });

    const events = m.store.readAll();
    const final = events.findIndex((e) => e.type === 'hour_final' && (e.body as { hour: number }).hour === HOUR);
    const late = events.findIndex((e) => e.key === `run:${body.runId}`);
    expect(final).toBeGreaterThanOrEqual(0);
    expect(final).toBeLessThan(late);
  });
});

describe('settings in the event table', () => {
  it('keep the accepted values in the body too, so an older version reads the same after a rollback', async () => {
    const m = makeApp();
    const change = settings({ reviveEnabled: true, bankRequired: true, difficulty: 3 });
    expect((await op(m, 'PUT', '/api/op/settings', change)).statusCode).toBe(200);
    const e = m.store.readAll().find((x) => x.type === 'settings_changed')!;
    expect((e.body as { settings: { reviveEnabled: boolean; bankRequired: boolean } }).settings).toMatchObject({ reviveEnabled: REVIVE_READY, bankRequired: BANK_READY });
    // The same request again still gets the stored outcome.
    const again = await op(m, 'PUT', '/api/op/settings', change);
    expect(again.statusCode).toBe(200);
    expect(m.store.readAll().filter((x) => x.type === 'settings_changed')).toHaveLength(1);
  });
});

describe('GET /api/table', () => {
  it('gives the hour table, the player\'s place, and after the boundary the written winner', async () => {
    const m = makeApp();
    const mika = randomUUID();
    const jana = randomUUID();
    const a = await playRun(m, mika, 'Mika', 3000);
    const b = await playRun(m, jana, 'Jana', 1200);
    const get = async (q: string) => (await m.app.fastify.inject({ method: 'GET', url: `/api/table${q}` })).json();

    const now = await get(`?player=${jana}`);
    expect(now.hour).toBe(HOUR);
    expect(now.final).toBe(false);
    expect(now.winner).toBeNull();
    expect(now.top.map((r: { nick: string }) => r.nick)).toHaveLength(2);
    const janaRank = now.top.find((r: { nick: string }) => r.nick === 'Jana').rank;
    expect(now.me).toEqual({ rank: janaRank, height: b.height, verify: 'replay', onTable: true });
    expect(now.record.height).toBe(Math.max(a.height, b.height));
    expect((await get('')).me).toBeNull();
    expect((await get(`?player=${randomUUID()}`)).me).toBeNull();

    // A hidden player is off the table but still sees the own best run.
    await op(m, 'POST', '/api/op/hide', { changeId: randomUUID(), playerId: jana, hidden: true });
    expect((await get(`?player=${jana}`)).me).toEqual({ rank: null, height: b.height, verify: 'replay', onTable: false });

    // After the boundary: final, and the winner is the one written in hour_final.
    m.clock.t = (HOUR + 1) * 3_600_000 + 120_000;
    const past = await get(`?player=${mika}&hour=${HOUR}`);
    expect(past.final).toBe(true);
    expect(past.closesInSec).toBe(0);
    expect(past.winner).toEqual({ nick: 'Mika', height: a.height });
    const written = m.store.readAll().filter((e) => e.type === 'hour_final');
    expect(written).toHaveLength(1);
    // The current hour is a new, empty table.
    expect((await get('')).top).toEqual([]);
  });

  it('refuses a malformed query', async () => {
    const m = makeApp();
    expect((await m.app.fastify.inject({ method: 'GET', url: '/api/table?player=x' })).statusCode).toBe(400);
    expect((await m.app.fastify.inject({ method: 'GET', url: '/api/table?hour=-1' })).statusCode).toBe(400);
  });
});

describe('hour boundary, first run of the hour (review 06, finding A3)', () => {
  it('writes hour_final before the first run of an hour when that run arrives at the boundary, once, also after a restart', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    // The round is issued inside the hour, and no run of this hour exists yet.
    const r = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
    const shape = shapeOf(m.app.packs.get('kotlin')!.json);
    const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
    const { inputs, steps } = botRun(ref, shape, r.config.sim, 1200);
    const end = replay(ref, shape, r.config.sim, inputs, steps, false);
    const body = { runId: randomUUID(), playerId, nick: 'Kasni', round: r.round, steps, inputs: inputs.map((x) => [x[0], x[1], x[2]]), claim: { height: end.height, hash: end.hash } };
    m.clock.t = (HOUR + 1) * 3_600_000 + 120_000;
    const res = await m.app.fastify.inject({ method: 'POST', url: '/api/run', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    expect(res.json()).toMatchObject({ why: 'late', onTable: false });
    const order = m.store.readAll().filter((e) => e.type === 'hour_final' || e.type === 'run_accepted').map((e) => e.type);
    expect(order).toEqual(['hour_final', 'run_accepted']);
    expect((m.store.readAll().find((e) => e.type === 'hour_final')!.body as { winner: unknown }).winner).toBeNull();
    m.store.close();
    const m2 = makeApp(m.dir, m.clock);
    await m2.app.fastify.inject({ method: 'GET', url: '/api/table' });
    expect(m2.store.readAll().filter((e) => e.type === 'hour_final')).toHaveLength(1);
  });
});

describe('review 06, findings A5 and A7', () => {
  it('A5: a settings change accepted under other switches gets its first outcome when sent again', async () => {
    const m = makeApp();
    const changeId = randomUUID();
    const requested = { ...DEFAULT_SETTINGS, reviveEnabled: true, bankRequired: true };
    const accepted = { ...requested, reviveEnabled: false, bankRequired: false }; // as an older version with the switches off
    const outcome = { changeId, settings: accepted, configHash: 'deadbeef' };
    m.app.record({ ts: m.clock.t, type: 'settings_changed', key: `op.settings:${changeId}`, epoch: 1, body: { changeId, settings: accepted, requested }, outcome: { status: 200, body: outcome } });
    const again = await op(m, 'PUT', '/api/op/settings', { changeId, settings: requested });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(outcome);
    const other = await op(m, 'PUT', '/api/op/settings', { changeId, settings: { ...requested, difficulty: 3 } });
    expect(other.statusCode).toBe(409);
    expect(m.store.readAll().filter((e) => e.type === 'settings_changed')).toHaveLength(1);
  });

  it('A7: a player seen only on the tower can be hidden, and leaves the tower', async () => {
    const m = makeApp();
    const playerId = randomUUID();
    const pos = await m.app.fastify.inject({ method: 'POST', url: '/api/pos', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ playerId, nick: 'Ruzno', hour: HOUR, height: 100 }) });
    expect(pos.statusCode).toBe(204);
    expect((await tablet(m)).tower).toHaveLength(1);
    const hide = await op(m, 'POST', '/api/op/hide', { changeId: randomUUID(), playerId, hidden: true });
    expect(hide.statusCode).toBe(200);
    expect((await tablet(m)).tower).toEqual([]);
  });
});
