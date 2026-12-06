// The booth entry through app.fastify.inject (ugovor, section 6, contract v3;
// task 06, criterion 8 without the extra life).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { RoundResponse } from '@hakaton/contract';
import { replay, shapeOf } from '@hakaton/sim';
import { botRun } from '../../sim/test/bot';
import { buildApp } from '../src/app';
import { bankCode, minuteOf } from '../src/hall/bank';
import { DEV_OPERATOR_KEY, readEnv } from '../src/env';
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
    dir = mkdtempSync(join(tmpdir(), 'hakaton-bank-'));
    dirs.push(dir);
  }
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example' });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  return { app: buildApp({ env, store, now: () => clock.t }), store, env, clock, dir };
}
type Made = ReturnType<typeof makeApp>;

/** The operator makes the booth entry required. PUT /api/op/settings keeps it off until the phone screen exists, so the event is written directly. */
function requireBank(m: Made): void {
  m.app.record({
    ts: m.clock.t, type: 'settings_changed', key: `op.settings:${randomUUID()}`, epoch: m.app.state.epoch,
    body: { settings: { ...DEFAULT_SETTINGS, bankRequired: true } }, outcome: { status: 200, body: {} },
  });
}
const post = (m: Made, url: string, body: unknown) => m.app.fastify.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const tablet = async (m: Made) => (await m.app.fastify.inject({ method: 'GET', url: '/api/tablet', headers: { 'x-display-key': m.app.access.keyFor(m.app.access.links()[0]!.id) } })).json();
const code = (m: Made) => bankCode(m.env.eventSecret, minuteOf(m.clock.t), 10);

async function playRun(m: Made, playerId = randomUUID(), nick = 'Mika') {
  const r = (await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` })).json() as RoundResponse;
  const shape = shapeOf(m.app.packs.get('kotlin')!.json);
  const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  const { inputs, steps } = botRun(ref, shape, r.config.sim, 1500);
  const end = replay(ref, shape, r.config.sim, inputs, steps, false);
  const res = await post(m, '/api/run', { runId: randomUUID(), playerId, nick, round: r.round, steps, inputs, claim: { height: end.height, hash: end.hash } });
  expect(res.statusCode).toBe(200);
  return { playerId, ...res.json() };
}

describe('booth entry', () => {
  it('puts a run that waits for the booth on the table, and the iPad shows the code', async () => {
    const m = makeApp();
    requireBank(m);
    const run = await playRun(m);
    expect(run).toMatchObject({ onTable: false, why: 'needs_bank' });
    const t0 = await tablet(m);
    expect(t0.table).toEqual([]);
    expect(t0.bank).toMatchObject({ required: true, symbols: 10, code: code(m) });

    const bankId = randomUUID();
    const res = await post(m, '/api/bank', { bankId, playerId: run.playerId, runId: run.runId, code: code(m) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ bankId, status: 'banked', runId: run.runId, onTable: true });
    expect((await tablet(m)).table.map((r: { nick: string }) => r.nick)).toEqual(['Mika']);
    const op = (await m.app.fastify.inject({ method: 'GET', url: '/api/op/state', headers: { authorization: `Bearer ${DEV_OPERATOR_KEY}` } })).json();
    expect(op.stats.banksThisHour).toBe(1);

    // The entry survives a restart.
    m.store.close();
    const m2 = makeApp(m.dir, m.clock);
    expect((await tablet(m2)).table.map((r: { nick: string }) => r.nick)).toEqual(['Mika']);
  });

  it('accepts the code of the previous minute, and refuses a wrong one with the attempts left, then 429', async () => {
    const m = makeApp();
    requireBank(m);
    const run = await playRun(m);
    const previous = bankCode(m.env.eventSecret, minuteOf(m.clock.t) - 1, 10);
    const right = code(m);
    const wrong = [(right[0]! + 1) % 10, right[1]!, right[2]!];
    if (wrong.join('') === previous.join('')) wrong[0] = (wrong[0]! + 1) % 10;
    const ask = (c: number[]) => post(m, '/api/bank', { bankId: randomUUID(), playerId: run.playerId, runId: run.runId, code: c });
    const first = await ask(wrong);
    expect(first.statusCode).toBe(422);
    expect(first.json()).toMatchObject({ error: 'wrong_code', attemptsLeft: 4 });
    for (let i = 0; i < 3; i += 1) await ask(wrong);
    expect((await ask(previous)).statusCode).toBe(200); // fifth attempt, the previous minute's code
    const sixth = await ask(right);
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error).toBe('rate_limited');
  });

  it('enters a run once: a second bankId gets 200 and changes nothing; the same bankId gets its first outcome', async () => {
    const m = makeApp();
    requireBank(m);
    const run = await playRun(m);
    const body = { bankId: randomUUID(), playerId: run.playerId, runId: run.runId, code: code(m) };
    const first = await post(m, '/api/bank', body);
    const again = await post(m, '/api/bank', body);
    expect(again.json()).toEqual(first.json());
    const other = await post(m, '/api/bank', { ...body, bankId: randomUUID() });
    expect(other.statusCode).toBe(200);
    expect(m.app.state.banked.size).toBe(1);
    expect((await tablet(m)).table).toHaveLength(1);
  });

  it('refuses an unknown run, another player\'s run, and an entry at the hour boundary', async () => {
    const m = makeApp();
    requireBank(m);
    const run = await playRun(m);
    expect((await post(m, '/api/bank', { bankId: randomUUID(), playerId: run.playerId, runId: randomUUID(), code: code(m) })).json().error).toBe('not_found');
    expect((await post(m, '/api/bank', { bankId: randomUUID(), playerId: randomUUID(), runId: run.runId, code: code(m) })).json().error).toBe('not_your_run');
    m.clock.t = (HOUR + 1) * 3_600_000 + 120_000;
    const late = await post(m, '/api/bank', { bankId: randomUUID(), playerId: run.playerId, runId: run.runId, code: code(m) });
    expect(late.statusCode).toBe(422);
    expect(late.json().error).toBe('hour_closed');
  });

  it('keeps the code off the iPad while the booth entry is not required', async () => {
    const m = makeApp();
    expect((await tablet(m)).bank).toEqual({ required: false, symbols: 10, code: null, changesInSec: 0 });
  });
});
