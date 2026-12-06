// Route tests for order 04-2: GET /api/round, POST /api/run, GET /api/tablet,
// GET /api/op/state. Everything goes through app.fastify.inject.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { INPUT_POWER, RUN_BODY_LIMIT, type RoundResponse, type RunRequest } from '@hakaton/contract';
import { replay, shapeOf, SIM_VERSION } from '@hakaton/sim';
import { botRun } from '../../sim/test/bot';
import { buildApp } from '../src/app';
import { DEV_OPERATOR_KEY, DEV_OWNER_EMAIL, readEnv } from '../src/env';
import { signRound } from '../src/sign';
import { EventStore } from '../src/store';

const HOUR = 495922;
const dirs: string[] = [];
const stores: EventStore[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'hakaton-api-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const s of stores.splice(0)) {
    try { s.close(); } catch { /* already closed */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Clock { t: number }
function makeApp(dir = tempDir(), clock: Clock = { t: HOUR * 3_600_000 + 60_000 }) {
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example' });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  const app = buildApp({ env, store, now: () => clock.t });
  return { app, store, env, clock, dir };
}
type Made = ReturnType<typeof makeApp>;

async function getRound(m: Made, playerId: string): Promise<RoundResponse> {
  const res = await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` });
  expect(res.statusCode).toBe(200);
  return res.json() as RoundResponse;
}

/** A run played by the deterministic bot on the round the server issued. */
async function botBody(m: Made, playerId: string, nick = 'Kodee-1234', maxSteps = 3000): Promise<RunRequest> {
  const r = await getRound(m, playerId);
  const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  const shape = shapeOf(m.app.packs.get('kotlin')!.json);
  const { inputs, steps } = botRun(ref, shape, r.config.sim, maxSteps);
  const end = replay(ref, shape, r.config.sim, inputs, steps, false);
  return {
    runId: randomUUID(), playerId, nick, round: r.round, steps,
    inputs: inputs.map((x) => [x[0], x[1], x[2]] as [number, number, number]),
    claim: { height: end.height, hash: end.hash },
  };
}

const postRun = (m: Made, body: unknown) => m.app.fastify.inject({
  method: 'POST', url: '/api/run', headers: { 'content-type': 'application/json' },
  payload: typeof body === 'string' ? body : JSON.stringify(body),
});
/** key null: no header at all. */
const getTablet = (m: Made, key: string | null = m.app.access.keyFor(m.app.access.links()[0]!.id)) => m.app.fastify.inject({
  method: 'GET', url: '/api/tablet', headers: key === null ? {} : { 'x-display-key': key },
});
const getOpState = (m: Made, key: string | null = DEV_OPERATOR_KEY) => m.app.fastify.inject({
  method: 'GET', url: '/api/op/state', headers: key === null ? {} : { authorization: `Bearer ${key}` },
});
/** Fields that start from zero after a restart (ugovor, section 8). */
const withoutProcessClock = (op: { server: Record<string, unknown> }) => ({ ...op, server: { ...op.server, startedSecAgo: 0 } });

describe('GET /api/round', () => {
  it('gives a signed round, the same seed for the same hour, and records config and pack once', async () => {
    const m = makeApp();
    const a = await getRound(m, randomUUID());
    const b = await getRound(m, randomUUID());
    expect(a.round).toEqual(b.round);
    expect(a.round).toMatchObject({ epoch: 1, hour: HOUR, variant: 0, simVersion: SIM_VERSION, packId: 'kotlin' });
    expect(a.config).toMatchObject({ difficulty: 2, reviveEnabled: true, bankRequired: false, bankSymbols: 10 });
    expect(a).not.toHaveProperty('lives');
    expect(a.nick).toBeNull();
    expect(a.hourClosesInSec).toBe(3600 - 60);
    expect(a.packUrl).toBe(m.app.packs.get('kotlin')!.url);
    const types = m.store.readAll().map((e) => e.type);
    expect(types.filter((t) => t === 'config_issued')).toHaveLength(1);
    expect(types.filter((t) => t === 'pack_seen')).toHaveLength(1);
    // Same seed after a restart, without anything written for it.
    const again = makeApp(m.dir, m.clock);
    expect((await getRound(again, randomUUID())).round.seed).toBe(a.round.seed);
  });
});

describe('POST /api/run', () => {
  it('a bot run is replayed, on the table, and shown on the tablet', async () => {
    const m = makeApp();
    const p = randomUUID();
    const body = await botBody(m, p, 'Mika');
    const res = await postRun(m, body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      runId: body.runId, status: 'accepted', height: body.claim.height, verify: 'replay', mismatch: false,
      permitUsed: false, epoch: 1, hour: HOUR, onTable: true, why: null,
    });
    expect(body.claim.height).toBeGreaterThan(0);
    const tablet = await getTablet(m);
    expect(tablet.statusCode).toBe(200);
    expect(tablet.json().table).toEqual([{ rank: 1, nick: 'Mika', height: body.claim.height, verify: 'replay' }]);
    expect(tablet.json().record).toEqual({ nick: 'Mika', height: body.claim.height, verify: 'replay' });
    expect((await getRound(m, p)).nick).toBe('Mika');
  });

  it('a false height gets the server height and counts as a mismatch', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const real = body.claim.height;
    body.claim = { ...body.claim, height: real + 500 };
    const res = await postRun(m, body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ height: real, mismatch: true, verify: 'replay' });
    expect((await getOpState(m)).json().stats.mismatches).toBe(1);
  });

  it('two equal requests at once, keys in another order: both 200, same outcome, one event', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(body).reverse()));
    const [a, b] = await Promise.all([postRun(m, body), postRun(m, reordered)]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect(m.store.readAll().filter((e) => e.type === 'run_accepted')).toHaveLength(1);
  });

  it('the same runId with a changed field is 409 id_conflict', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    expect((await postRun(m, body)).statusCode).toBe(200);
    const res = await postRun(m, { ...body, claim: { ...body.claim, hash: '00000000' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('id_conflict');
  });

  it('a bad signature is 422, a body over RUN_BODY_LIMIT is 413', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const sig = (body.round.sig[0] === 'a' ? 'b' : 'a') + body.round.sig.slice(1);
    const bad = await postRun(m, { ...body, round: { ...body.round, sig } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toBe('bad_signature');
    const big = await postRun(m, JSON.stringify({ ...body, pad: 'x'.repeat(RUN_BODY_LIMIT + 1024) }));
    expect(big.statusCode).toBe(413);
    expect(big.json().error).toBe('too_large');
  });

  it('a second run of the same player within 5 s is 429 with retryAfterSec', async () => {
    const m = makeApp();
    const p = randomUUID();
    expect((await postRun(m, await botBody(m, p))).statusCode).toBe(200);
    m.clock.t += 2000;
    const res = await postRun(m, await botBody(m, p));
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: 'rate_limited', retryAfterSec: 3 });
  });

  it('POWER in a run of this sim version is accepted (task 05, sim version 2); a negative one is 400; another version keeps it as received', async () => {
    const m = makeApp();
    const same = await botBody(m, randomUUID());
    same.inputs.push([same.steps - 1, INPUT_POWER, 1]);
    const r1 = await postRun(m, same);
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toMatchObject({ verify: 'replay' });
    const negative = await botBody(m, randomUUID());
    negative.inputs.push([negative.steps - 1, INPUT_POWER, -1]);
    const r0 = await postRun(m, negative);
    expect(r0.statusCode).toBe(400);
    expect(r0.json().error).toBe('invalid');

    const other = await botBody(m, randomUUID());
    other.inputs.push([other.steps - 1, INPUT_POWER, 1]);
    const round = { ...other.round, simVersion: SIM_VERSION + 1 };
    round.sig = signRound(m.env.eventSecret, round);
    const r2 = await postRun(m, { ...other, round, claim: { height: 77, hash: 'abcdef01' } });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toMatchObject({ verify: 'none', height: 77, mismatch: false, onTable: false, why: 'old_version' });
  });

  it('a run that arrives at the hour boundary is late, before it it counts', async () => {
    const m = makeApp();
    const onTime = await botBody(m, randomUUID());
    const late = await botBody(m, randomUUID());
    m.clock.t = (HOUR + 1) * 3_600_000 + 120_000 - 1;
    expect((await postRun(m, onTime)).json()).toMatchObject({ onTable: true, why: null });
    m.clock.t += 1;
    expect((await postRun(m, late)).json()).toMatchObject({ onTable: false, why: 'late' });
    expect((await getOpState(m)).json().stats.lateRuns).toBe(1);
  });
});

describe('access', () => {
  it('tablet and op/state without a key or with a wrong one: 401 with no-store', async () => {
    const m = makeApp();
    for (const res of [await getTablet(m, null), await getTablet(m, 'wrong'), await getOpState(m, null), await getOpState(m, 'wrong')]) {
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toBe('unauthorized');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('op/state gives the tablet address from PUBLIC_URL, never from Host', async () => {
    const m = makeApp();
    const res = await m.app.fastify.inject({
      method: 'GET', url: '/api/op/state', headers: { cookie: `op_session=${m.app.access.newSession(DEV_OWNER_EMAIL, m.clock.t)}`, host: 'evil.example' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().tabletUrl).toBe(`https://game.example/tablet/#k=${m.app.access.keyFor(m.app.access.links()[0]!.id)}`);
    expect(res.json().hours.at(-1)).toMatchObject({ hour: HOUR, final: false, winner: null });
    const tablet = (await getTablet(m)).json();
    expect(tablet).toMatchObject({ joinUrl: 'https://game.example/', tower: [], recruiters: [], bank: { code: null, symbols: 10, required: false } });
    expect(tablet.hour.label).toMatch(/^\d\d:00–\d\d:00$/);
  });
});

describe('restart', () => {
  it('state, tablet and op/state are the same after the table is opened again; the first nick stays', async () => {
    const m = makeApp();
    const p = randomUUID();
    expect((await postRun(m, await botBody(m, p, 'Prvi', 2000))).statusCode).toBe(200);
    m.clock.t += 6000;
    expect((await postRun(m, await botBody(m, p, 'Drugi', 3000))).statusCode).toBe(200);
    const tablet = (await getTablet(m)).json();
    const op = (await getOpState(m)).json();
    expect(tablet.table).toHaveLength(1);
    expect(tablet.table[0].nick).toBe('Prvi');
    expect(op.stats).toMatchObject({ playersTotal: 1, runsTotal: 2, runsThisHour: 2, mismatches: 0 });
    m.store.close();

    const again = makeApp(m.dir, m.clock);
    expect(again.app.state).toEqual(m.app.state);
    expect((await getTablet(again)).json()).toEqual(tablet);
    expect(withoutProcessClock((await getOpState(again)).json())).toEqual(withoutProcessClock(op));
  });
});
