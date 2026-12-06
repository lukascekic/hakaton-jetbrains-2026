// Adversarial security and data-integrity tests added by review 04 (call B).
// Not committed by the reviewer; lead reviews and commits/applies fixes.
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
import { DEV_OPERATOR_KEY, readEnv } from '../src/env';
import { hourBoundary } from '../src/state';
import { EventStore } from '../src/store';

const HOUR = 495922;
const dirs: string[] = [];
const stores: EventStore[] = [];

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'hakaton-review-b-'));
  dirs.push(d);
  return d;
}

afterEach(() => {
  for (const s of stores.splice(0)) {
    try { s.close(); } catch { /* already closed */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeApp(dir = tempDir(), now: () => number = () => HOUR * 3_600_000 + 60_000) {
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example' });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  const app = buildApp({ env, store, now });
  return { app, store, env, dir };
}
type Made = ReturnType<typeof makeApp>;

async function getRound(m: Made, playerId: string): Promise<RoundResponse> {
  const res = await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` });
  expect(res.statusCode).toBe(200);
  return res.json() as RoundResponse;
}

async function botBody(m: Made, playerId: string, nick = 'Kodee-1234', maxSteps = 2000): Promise<RunRequest> {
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

const postRun = (m: Made, body: unknown, contentType = 'application/json') => m.app.fastify.inject({
  method: 'POST', url: '/api/run', headers: { 'content-type': contentType },
  payload: typeof body === 'string' ? body : JSON.stringify(body),
});

describe('review B — hour_final ordering across async body read / tick', () => {
  it('writes hour_final BEFORE a command whose handler timestamp is at or after hourBoundary', async () => {
    const boundary = hourBoundary(HOUR);
    let mode: 'normal' | 'crossing' = 'normal';
    // After review round 1 every handler reads the clock once and closes hours
    // with that same ts, so the request is simply handled at the boundary.
    const now = () => (mode === 'normal' ? HOUR * 3_600_000 + 60_000 : boundary);
    const m = makeApp(tempDir(), now);

    // One valid run before the hour boundary.
    const first = await botBody(m, randomUUID(), 'Prvi');
    expect((await postRun(m, first)).statusCode).toBe(200);

    // Next request headers arrive 1 ms before the boundary; body finishes at the boundary.
    const second = await botBody(m, randomUUID(), 'Drugi');
    mode = 'crossing';
    const res = await postRun(m, second);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ onTable: false, why: 'late' });

    // Contract section 12: hour_final must be recorded BEFORE the command at/after the boundary.
    const events = m.store.readAll();
    const finalIdx = events.findIndex((e) => e.type === 'hour_final');
    const secondIdx = events.findIndex((e) => e.key === `run:${second.runId}`);
    expect(finalIdx).toBeGreaterThan(-1);
    expect(finalIdx).toBeLessThan(secondIdx);
  });

  it('GET /api/op/state never reports final: true with winner: null when a winning run exists', async () => {
    const boundary = hourBoundary(HOUR);
    const m = makeApp(tempDir(), () => HOUR * 3_600_000 + 60_000);
    const first = await botBody(m, randomUUID(), 'Pobednik');
    expect((await postRun(m, first)).statusCode).toBe(200);

    // In m2: calls 1-2 are buildApp (startedAt + closeHours at start, before the
    // boundary); call 3 is the opState handler, at the boundary.
    let calls = 0;
    const m2 = makeApp(m.dir, () => {
      calls += 1;
      return calls <= 2 ? boundary - 1 : boundary;
    });
    const res = await m2.app.fastify.inject({
      method: 'GET', url: '/api/op/state', headers: { authorization: `Bearer ${DEV_OPERATOR_KEY}` },
    });
    expect(res.statusCode).toBe(200);
    const hourEntry = res.json().hours.find((h: { hour: number }) => h.hour === HOUR);
    expect(hourEntry.final).toBe(true);
    expect(hourEntry.winner).not.toBeNull();
  });
});

describe('review B — input limits and contract validation on POST /api/run', () => {
  it('rejects permit when there is no CONTINUE (kind 3) input (ugovor, section 4)', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const withStrayPermit = { ...body, permit: { kind: 'revive' as const, id: randomUUID() } };
    const res = await postRun(m, withStrayPermit);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid');
  });

  it('rejects out-of-range MOVE values (< 0 or > 1023) for same simVersion (ugovor, section 4)', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const neg = { ...body, runId: randomUUID(), inputs: [[0, 1, -1]] };
    const over = { ...body, runId: randomUUID(), inputs: [[0, 1, 1024]] };
    expect((await postRun(m, neg)).statusCode).toBe(400);
    expect((await postRun(m, over)).statusCode).toBe(400);
  });
});

describe('review B — production env checks (env.ts)', () => {
  const baseProd = {
    NODE_ENV: 'production',
    OPERATOR_KEY: 'a'.repeat(32),
    EVENT_SECRET: 'b'.repeat(48),
    PUBLIC_URL: 'https://hakaton.autoservisx.rs',
    GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'example-google-secret',
    OWNER_EMAIL: 'owner@gmail.com',
  };

  it('empty DISPLAY_KEY="" (as copied from deploy/.env.example) does not crash the start', () => {
    expect(() => readEnv({ ...baseProd, DISPLAY_KEY: '' })).not.toThrow();
  });

  it('rejects malformed PUBLIC_URL with query string or credentials', () => {
    expect(() => readEnv({ ...baseProd, PUBLIC_URL: 'https://hakaton.autoservisx.rs?x=1' })).toThrow();
    expect(() => readEnv({ ...baseProd, PUBLIC_URL: 'https://user:pass@hakaton.autoservisx.rs' })).toThrow();
  });
});

describe('review B — adversarial security and idempotency checks', () => {
  it('concurrent POST /api/run with same runId and DIFFERENT bodies: one 200, one 409, one event', async () => {
    const m = makeApp();
    const a = await botBody(m, randomUUID(), 'Jedan');
    const b = { ...a, claim: { ...a.claim, hash: a.claim.hash === '00000000' ? '11111111' : '00000000' } };
    const [r1, r2] = await Promise.all([postRun(m, a), postRun(m, b)]);
    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    expect(m.store.readAll().filter((e) => e.type === 'run_accepted')).toHaveLength(1);
  });

  it('rejected run leaves no trace, and the same runId can succeed afterward with a valid body', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const badSig = (body.round.sig[0] === '0' ? '1' : '0') + body.round.sig.slice(1);
    expect((await postRun(m, { ...body, round: { ...body.round, sig: badSig } })).statusCode).toBe(422);
    expect(m.store.readAll().filter((e) => e.type === 'run_accepted')).toHaveLength(0);
    expect((await postRun(m, body)).statusCode).toBe(200);
    expect(m.store.readAll().filter((e) => e.type === 'run_accepted')).toHaveLength(1);
  });

  it('rejects __proto__ poisoning, invalid JSON, wrong content-type, unordered inputs, and step === steps with contract headers', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const cases = [
      await postRun(m, `{"__proto__":{"polluted":true}}`),
      await postRun(m, '{bad json'),
      await postRun(m, JSON.stringify(body), 'text/plain'),
      await postRun(m, { ...body, inputs: [[10, 1, 500], [5, 1, 500]] }),
      await postRun(m, { ...body, inputs: [[body.steps, 1, 500]] }),
      await postRun(m, { ...body, steps: 0, inputs: [] }),
      await postRun(m, { ...body, extraField: 1 }),
    ];
    for (const res of cases) {
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('invalid');
      expect(res.headers['x-contract-version']).toBeDefined();
      expect(res.headers['x-sim-version']).toBeDefined();
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('unknown /api/ route returns 404 with contract headers and no-store', async () => {
    const m = makeApp();
    const res = await m.app.fastify.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('not_found');
    expect(res.headers['x-contract-version']).toBeDefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('bearer auth rejects empty/malformed/padded Authorization headers with 401 and no-store', async () => {
    const m = makeApp();
    for (const auth of ['', 'Bearer ', `Basic ${DEV_OPERATOR_KEY}`, `Bearer ${DEV_OPERATOR_KEY} `, `bearer ${DEV_OPERATOR_KEY}`]) {
      const res = await m.app.fastify.inject({ method: 'GET', url: '/api/op/state', headers: { authorization: auth } });
      expect(res.statusCode).toBe(401);
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('accepted runId still returns its stored 200 outcome after an event_reset (step 3 before step 4)', async () => {
    const m = makeApp();
    const body = await botBody(m, randomUUID());
    const first = await postRun(m, body);
    expect(first.statusCode).toBe(200);
    m.app.record({ ts: HOUR * 3_600_000 + 70_000, type: 'event_reset', key: `op.reset:${randomUUID()}`, epoch: 1, body: {}, outcome: { status: 200, body: { status: 'reset', epoch: 2 } } });
    expect(m.app.state.epoch).toBe(2);
    const retry = await postRun(m, body);
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(first.json());
  });
});