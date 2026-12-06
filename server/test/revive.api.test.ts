// The four revive paths through app.fastify.inject (ugovor, section 6;
// task 06, criterion 7). The rules themselves are tested in hall.revive.test.ts.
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
import { RECRUIT_STEPS, REVIVE_TTL_MS } from '../src/hall/revive';
import { readEnv } from '../src/env';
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
    dir = mkdtempSync(join(tmpdir(), 'hakaton-revive-'));
    dirs.push(dir);
  }
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, PUBLIC_URL: 'https://game.example' });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  const app = buildApp({ env, store, now: () => clock.t });
  return { app, store, env, clock, dir };
}
type Made = ReturnType<typeof makeApp>;

/** The operator switches revives on. PUT /api/op/settings does not exist yet, so the event is written directly. */
function setRevives(m: Made, reviveEnabled: boolean): void {
  m.app.record({
    ts: m.clock.t, type: 'settings_changed', key: `op.settings:${randomUUID()}`, epoch: m.app.state.epoch,
    body: { settings: { ...DEFAULT_SETTINGS, reviveEnabled } }, outcome: { status: 200, body: {} },
  });
}

/** Revives are on by default (Luka, 2026-12-06); tests that need them say so anyway. */
function enableRevives(m: Made): void {
  setRevives(m, true);
}

async function getRound(m: Made, playerId: string): Promise<RoundResponse> {
  const res = await m.app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` });
  expect(res.statusCode).toBe(200);
  return res.json() as RoundResponse;
}
const post = (m: Made, url: string, body: unknown) => m.app.fastify.inject({
  method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body),
});
const status = async (m: Made, reviveId: string) => (await m.app.fastify.inject({ method: 'GET', url: `/api/revive/${reviveId}` })).json();
const eventsOf = (m: Made, type: string) => m.store.readAll().filter((e) => e.type === type);

async function openBody(m: Made, playerId = randomUUID(), nick = 'Kodee-4821') {
  const r = await getRound(m, playerId);
  return { reviveId: randomUUID(), playerId, nick, runId: randomUUID(), round: r.round, atStep: 3120, height: 640 };
}

/** What a recruit sends after 900 steps: the bot's inputs on the round the server issued. */
async function readyBody(m: Made, playerId: string) {
  const r = await getRound(m, playerId);
  const shape = shapeOf(m.app.packs.get('kotlin')!.json);
  const { inputs, steps } = botRun({ seed: r.round.seed, simVersion: r.round.simVersion }, shape, r.config.sim, RECRUIT_STEPS);
  expect(steps).toBe(RECRUIT_STEPS); // the bot is still alive after 900 steps
  return { playerId, round: r.round, steps, inputs: inputs.map((x) => [x[0], x[1], x[2]]) };
}

describe('revive paths', () => {
  it('revives are on by default', () => {
    expect(DEFAULT_SETTINGS.reviveEnabled).toBe(true);
  });

  it('refuses to open while revives are switched off', async () => {
    const m = makeApp();
    setRevives(m, false);
    const res = await post(m, '/api/revive', await openBody(m));
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe('revive_disabled');
    expect(res.headers['x-contract-version']).toBeDefined();
    expect(eventsOf(m, 'revive_opened')).toHaveLength(0);
  });

  it('goes open, claimed, ready, and the fallen player reads each state', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    const opened = await post(m, '/api/revive', open);
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toEqual({ reviveId: open.reviveId, state: 'open', joinUrl: `https://game.example/?r=${open.reviveId}`, expiresInSec: 600 });
    expect(await status(m, open.reviveId)).toEqual({ reviveId: open.reviveId, state: 'open', byNick: null, expiresInSec: 600 });

    const recruit = randomUUID();
    m.clock.t += 30_000;
    const claimed = await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: recruit, nick: 'Kodee-9077' });
    expect(claimed.statusCode).toBe(200);
    expect(claimed.json()).toEqual({ reviveId: open.reviveId, state: 'claimed', forNick: 'Kodee-4821' });
    expect(await status(m, open.reviveId)).toEqual({ reviveId: open.reviveId, state: 'claimed', byNick: 'Kodee-9077', expiresInSec: 570 });

    m.clock.t += 20_000;
    const ready = await post(m, `/api/revive/${open.reviveId}/ready`, await readyBody(m, recruit));
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ reviveId: open.reviveId, state: 'ready' });
    expect(await status(m, open.reviveId)).toEqual({ reviveId: open.reviveId, state: 'ready', byNick: 'Kodee-9077', expiresInSec: null });
  });

  it('answers a repeated request with the first outcome and one event, and another body with 409', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    const first = await post(m, '/api/revive', open);
    m.clock.t += 45_000;
    const again = await post(m, '/api/revive', { ...open });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json()); // values from the moment it was accepted
    expect(eventsOf(m, 'revive_opened')).toHaveLength(1);
    const other = await post(m, '/api/revive', { ...open, height: 641 });
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toBe('id_conflict');
  });

  it('takes one of two recruits who answer at the same moment', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    await post(m, '/api/revive', open);
    const [a, b] = await Promise.all([
      post(m, `/api/revive/${open.reviveId}/claim`, { playerId: randomUUID(), nick: 'Prvi' }),
      post(m, `/api/revive/${open.reviveId}/claim`, { playerId: randomUUID(), nick: 'Drugi' }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 422]);
    expect([a, b].find((r) => r.statusCode === 422)!.json().error).toBe('revive_taken');
    expect(eventsOf(m, 'revive_claimed')).toHaveLength(1);
  });

  it('keeps a frozen run across a server restart', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    await post(m, '/api/revive', open);
    const recruit = randomUUID();
    await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: recruit, nick: 'Kodee-9077' });
    const before = await status(m, open.reviveId);
    m.store.close();

    const m2 = makeApp(m.dir, m.clock);
    expect(await status(m2, open.reviveId)).toEqual(before);
    const ready = await post(m2, `/api/revive/${open.reviveId}/ready`, await readyBody(m2, recruit));
    expect(ready.statusCode).toBe(200);
    expect((await status(m2, open.reviveId)).state).toBe('ready');
  });

  it('lets a call run out after 600 s', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    await post(m, '/api/revive', open);
    m.clock.t += REVIVE_TTL_MS;
    expect(await status(m, open.reviveId)).toEqual({ reviveId: open.reviveId, state: 'expired', byNick: null, expiresInSec: 0 });
    const late = await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: randomUUID(), nick: 'Kasni' });
    expect(late.statusCode).toBe(422);
    expect(late.json().error).toBe('revive_expired');
  });

  it('refuses a changed round, a wrong number of steps and an unknown revive', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    const forged = await post(m, '/api/revive', { ...open, round: { ...open.round, seed: open.round.seed + 1 } });
    expect(forged.statusCode).toBe(422);
    expect(forged.json().error).toBe('bad_signature');

    await post(m, '/api/revive', open);
    const recruit = randomUUID();
    await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: recruit, nick: 'Kodee-9077' });
    const body = await readyBody(m, recruit);
    const short = await post(m, `/api/revive/${open.reviveId}/ready`, { ...body, steps: 899 });
    expect(short.statusCode).toBe(400);
    expect((await status(m, open.reviveId)).state).toBe('claimed');

    const unknown = await m.app.fastify.inject({ method: 'GET', url: `/api/revive/${randomUUID()}` });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBe('not_found');
  });

  it('lets a player open one revive every 10 s', async () => {
    const m = makeApp();
    enableRevives(m);
    const playerId = randomUUID();
    expect((await post(m, '/api/revive', await openBody(m, playerId))).statusCode).toBe(200);
    m.clock.t += 4000;
    const soon = await post(m, '/api/revive', await openBody(m, playerId));
    expect(soon.statusCode).toBe(429);
    expect(soon.json()).toMatchObject({ error: 'rate_limited', retryAfterSec: 6 });
    m.clock.t += 6000;
    expect((await post(m, '/api/revive', await openBody(m, playerId))).statusCode).toBe(200);
  });
});

describe('run with a revive permit (I9)', () => {
  /** A fallen player, a recruit who answers and survives 900 steps: the permit is ready. */
  async function readyRevive(m: Made, atStep = 100) {
    const open = { ...(await openBody(m)), atStep };
    expect((await post(m, '/api/revive', open)).statusCode).toBe(200);
    const recruit = randomUUID();
    expect((await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: recruit, nick: 'Kodee-9077' })).statusCode).toBe(200);
    expect((await post(m, `/api/revive/${open.reviveId}/ready`, await readyBody(m, recruit))).statusCode).toBe(200);
    return open;
  }

  /** The fallen player's run: the bot's inputs plus one CONTINUE at the given step. */
  function runBody(m: Made, open: Awaited<ReturnType<typeof readyRevive>>, opts: { runId?: string; continueAt?: number; permit?: boolean; continues?: number } = {}) {
    const r = open.round;
    const config = m.app.state.configs.get(r.configHash)!;
    const shape = shapeOf(m.app.packs.get('kotlin')!.json);
    const ref = { seed: r.seed, simVersion: r.simVersion };
    const { inputs, steps } = botRun(ref, shape, config.sim, 1500);
    const at = opts.continueAt ?? open.atStep;
    expect(steps).toBeGreaterThan(at + 1);
    const extra = Array.from({ length: opts.continues ?? 1 }, (_, i) => [at + i, 3, 0] as [number, number, number]);
    const all = [...inputs.map((x) => [x[0], x[1], x[2]] as [number, number, number]), ...extra].sort((a, b) => a[0] - b[0]);
    const end = replay(ref, shape, config.sim, all, steps, true);
    return {
      runId: opts.runId ?? open.runId, playerId: open.playerId, nick: open.nick, round: r, steps, inputs: all,
      claim: { height: end.height, hash: end.hash },
      ...(opts.permit === false ? {} : { permit: { kind: 'revive', id: open.reviveId } }),
    };
  }

  it('spends a ready permit once, in the event that accepts the run', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await readyRevive(m);
    const body = runBody(m, open);
    const first = await post(m, '/api/run', body);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ permitUsed: true, verify: 'replay' });
    expect((await status(m, open.reviveId)).state).toBe('used');

    // The same run sent again gets its first outcome; still one event.
    const again = await post(m, '/api/run', body);
    expect(again.json()).toEqual(first.json());
    expect(eventsOf(m, 'run_accepted')).toHaveLength(1);

    // Another run with the same permit finds it used: it ends where the player fell.
    m.clock.t += 6000;
    const second = await post(m, '/api/run', runBody(m, open, { runId: randomUUID() }));
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ permitUsed: false, mismatch: true, verify: 'replay' });
  });

  it('does not take a permit at another fall step, and leaves it ready', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await readyRevive(m);
    const res = await post(m, '/api/run', runBody(m, open, { continueAt: open.atStep + 1 }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ permitUsed: false, mismatch: true });
    expect((await status(m, open.reviveId)).state).toBe('ready');
  });

  it('refuses a CONTINUE without a permit, a permit without a CONTINUE, and two CONTINUEs', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await readyRevive(m);
    const noPermit = await post(m, '/api/run', runBody(m, open, { permit: false }));
    expect(noPermit.statusCode).toBe(400);
    const noContinue = await post(m, '/api/run', runBody(m, open, { continues: 0 }));
    expect(noContinue.statusCode).toBe(400);
    const twice = await post(m, '/api/run', runBody(m, open, { continues: 2 }));
    expect(twice.statusCode).toBe(400);
    expect(eventsOf(m, 'run_accepted')).toHaveLength(0);
    expect((await status(m, open.reviveId)).state).toBe('ready');
  });

  it('keeps a spent permit spent after a restart', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await readyRevive(m);
    const body = runBody(m, open);
    const first = (await post(m, '/api/run', body)).json();
    m.store.close();
    const m2 = makeApp(m.dir, m.clock);
    expect((await status(m2, open.reviveId)).state).toBe('used');
    expect((await post(m2, '/api/run', body)).json()).toEqual(first);
  });
});

describe('review 06, findings B1 and B3', () => {
  it('B1: a recruit report with a MOVE on every step and POWER on some is accepted (contract v4)', async () => {
    const m = makeApp();
    enableRevives(m);
    const open = await openBody(m);
    await post(m, '/api/revive', open);
    const recruit = randomUUID();
    await post(m, `/api/revive/${open.reviveId}/claim`, { playerId: recruit, nick: 'Gusti' });
    const r = await getRound(m, recruit);
    const inputs: [number, number, number][] = [];
    for (let k = 0; k < 900; k += 1) {
      inputs.push([k, 1, (k * 7) % 1024]);
      if (k % 10 === 0) inputs.push([k, 2, 1]);
    }
    expect(inputs.length).toBeGreaterThan(900);
    const res = await post(m, `/api/revive/${open.reviveId}/ready`, { playerId: recruit, round: r.round, steps: 900, inputs });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ reviveId: open.reviveId, state: 'ready' });
  });

  it('B3: an event that is written but cannot be applied goes to onApplyError, and record throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hakaton-apply-'));
    dirs.push(dir);
    const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
    const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir });
    const store = new EventStore(join(dir, 'events.sqlite'));
    stores.push(store);
    const seen: string[] = [];
    const app = buildApp({ env, store, now: () => 1_000_000, onApplyError: (_err, e) => { seen.push(e.type); } });
    // revive_claimed for a revive that was never opened cannot be applied.
    expect(() => app.record({ ts: 1, type: 'revive_claimed', key: 'revive.claim:x:y', epoch: 1, body: { playerId: 'p', nick: 'n' }, outcome: { status: 200, body: { reviveId: 'missing' } } })).toThrow();
    expect(seen).toEqual(['revive_claimed']);
  });
});
