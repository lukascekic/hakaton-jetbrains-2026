import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { INPUT_CONTINUE, type RoundResponse, type RunRequest } from '@hakaton/contract';
import { replay, shapeOf } from '@hakaton/sim';
import { botRun } from '../../sim/test/bot';
import { buildApp } from '../src/app';
import { readEnv } from '../src/env';
import * as revive from '../src/hall/revive';
import { DEFAULT_SETTINGS } from '../src/state';
import { EventStore } from '../src/store';

const now = 495922 * 3_600_000 + 60_000;
const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
const dirs: string[] = [];
const servers = new Map<ReturnType<typeof buildApp>, EventStore>();

afterEach(async () => {
  vi.restoreAllMocks();
  for (const [app, store] of servers) {
    await app.fastify.close();
    store.close();
  }
  servers.clear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'hakaton-p2-'));
  dirs.push(dir);
  return dir;
}

function openApp(dir = tempDir(), dropReply = false) {
  const env = readEnv({
    DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir,
    FAULT_DROP_AFTER_COMMIT: dropReply ? '1' : '0',
  });
  const store = new EventStore(join(dir, 'events.sqlite'));
  const app = buildApp({ env, store, now: () => now });
  servers.set(app, store);
  return { app, store, dir };
}

type Instance = ReturnType<typeof openApp>;

async function closeApp({ app, store }: Instance) {
  await app.fastify.close();
  store.close();
  servers.delete(app);
}

async function issueRound({ app }: Instance, playerId: string): Promise<RoundResponse> {
  const reply = await app.fastify.inject({ method: 'GET', url: `/api/round?player=${playerId}` });
  expect(reply.statusCode).toBe(200);
  return reply.json<RoundResponse>();
}

async function roundShape({ app }: Instance, round: RoundResponse) {
  const pack = await app.fastify.inject({ method: 'GET', url: round.packUrl });
  expect(pack.statusCode).toBe(200);
  return shapeOf(pack.json());
}

function post({ app }: Instance, url: string, body: unknown) {
  return app.fastify.inject({
    method: 'POST', url, headers: { 'content-type': 'application/json' },
    payload: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function playedRun(instance: Instance): Promise<RunRequest> {
  const playerId = randomUUID();
  const descriptor = await issueRound(instance, playerId);
  const { round, config } = descriptor;
  const shape = await roundShape(instance, descriptor);
  const { inputs, steps } = botRun(round, shape, config.sim, 1000);
  const end = replay(round, shape, config.sim, inputs, steps, false);
  return {
    runId: randomUUID(), playerId, nick: 'Player', round, inputs: inputs.map(([step, kind, value]) => [step, kind, value]), steps,
    claim: { height: end.height, hash: end.hash },
  };
}

function reorder(run: RunRequest): string {
  return JSON.stringify(Object.fromEntries(Object.entries({
    ...run, round: Object.fromEntries(Object.entries(run.round).reverse()),
  }).reverse()));
}

async function checkRunRace(instance: Instance, run: RunRequest) {
  const key = `run:${run.runId}`;
  const [a, b] = await Promise.all([post(instance, '/api/run', run), post(instance, '/api/run', reorder(run))]);
  expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
  expect(b.json()).toEqual(a.json());
  const rows = instance.store.readAll().filter((row) => row.key === key);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ type: 'run_accepted', outcome: { status: 200, body: a.json() } });
  return a.json();
}

function enableRevives({ app }: Instance) {
  // The live operator switch is held off until task 05 wires up the client.
  // Seed a normal settings event so the revive HTTP routes can be tested.
  const settings = { ...DEFAULT_SETTINGS, reviveEnabled: true };
  app.record({
    ts: now, type: 'settings_changed', key: `op.settings:${randomUUID()}`, epoch: 1,
    body: { settings }, outcome: { status: 200, body: { settings } },
  });
}

async function openRevive(instance: Instance) {
  const playerId = randomUUID();
  const descriptor = await issueRound(instance, playerId);
  const open = {
    reviveId: randomUUID(), runId: randomUUID(), playerId, nick: 'Player',
    round: descriptor.round, atStep: 100, height: 20,
  };
  expect((await post(instance, '/api/revive', open)).statusCode).toBe(200);
  return { open, descriptor };
}

async function raceClaims(instance: Instance, reviveId: string) {
  const path = `/api/revive/${reviveId}/claim`;
  const requests = [{ playerId: randomUUID(), nick: 'First' }, { playerId: randomUUID(), nick: 'Second' }];
  const replies = await Promise.all(requests.map((request) => post(instance, path, request)));
  const rows = instance.store.readAll().filter((row) =>
    row.type === 'revive_claimed' && row.key?.startsWith(`revive.claim:${reviveId}:`));
  return { requests, replies, rows };
}

function checkClaimRace({ replies, requests, rows }: Awaited<ReturnType<typeof raceClaims>>) {
  expect(rows, 'one committed recruit claim').toHaveLength(1);
  expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 422]);
  const accepted = replies.findIndex((reply) => reply.statusCode === 200);
  expect(replies[1 - accepted].json().error).toBe('revive_taken');
  expect(rows[0].body).toEqual(requests[accepted]);
  expect(rows[0].outcome).toEqual({ status: 200, body: replies[accepted].json() });
}

it('P2: 50 pairs of identical runs with reordered JSON write one event per run and survive restart', async () => {
  const instance = openApp();
  const confirmations = [];
  for (let pair = 0; pair < 50; pair += 1) {
    const run = await playedRun(instance);
    confirmations.push({ run, outcome: await checkRunRace(instance, run) });
  }
  await closeApp(instance);

  const restarted = openApp(instance.dir);
  for (const { run, outcome } of confirmations) {
    const reply = await post(restarted, '/api/run', reorder(run));
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual(outcome);
  }
  expect(restarted.store.readAll().filter((row) => row.type === 'run_accepted')).toHaveLength(50);
});

it('P2: 50 pairs of recruits competing for the same call each commit only one claim', async () => {
  const instance = openApp();
  enableRevives(instance);
  for (let pair = 0; pair < 50; pair += 1) {
    const { open } = await openRevive(instance);
    checkClaimRace(await raceClaims(instance, open.reviveId));
  }
});

it('P2: both replies for a continued run show the same outcome and the permit is spent once', async () => {
  const instance = openApp();
  enableRevives(instance);
  const { open, descriptor } = await openRevive(instance);
  const recruit = randomUUID();
  const path = `/api/revive/${open.reviveId}`;
  expect((await post(instance, `${path}/claim`, { playerId: recruit, nick: 'Recruit' })).statusCode).toBe(200);
  const recruitRound = await issueRound(instance, recruit);
  const recruitShape = await roundShape(instance, recruitRound);
  const mission = botRun(recruitRound.round, recruitShape, recruitRound.config.sim, 900);
  expect(mission.steps).toBe(900);
  // Only the two fields the contract knows: the bot of sim version 2 returns more (merge with task 05).
  const ready = await post(instance, `${path}/ready`, { playerId: recruit, round: recruitRound.round, steps: mission.steps, inputs: mission.inputs });
  expect(ready.statusCode).toBe(200);

  const shape = await roundShape(instance, descriptor);
  const { inputs, steps } = botRun(open.round, shape, descriptor.config.sim, 1500);
  expect(steps).toBeGreaterThan(open.atStep);
  const continuedInputs: RunRequest['inputs'] = inputs.map(([step, kind, value]) => [step, kind, value]);
  continuedInputs.push([open.atStep, INPUT_CONTINUE, 0]);
  continuedInputs.sort((a, b) => a[0] - b[0]);
  const end = replay(open.round, shape, descriptor.config.sim, continuedInputs, steps, true);
  const run: RunRequest = {
    runId: open.runId, playerId: open.playerId, nick: open.nick, round: open.round,
    inputs: continuedInputs, steps, claim: { height: end.height, hash: end.hash },
    permit: { kind: 'revive', id: open.reviveId },
  };
  expect(await checkRunRace(instance, run)).toMatchObject({ permitUsed: true });
  expect((await instance.app.fastify.inject(path)).json().state).toBe('used');
  expect(instance.store.readAll().filter((row) => row.type === 'run_accepted')).toHaveLength(1);
});

it('P2 control: the same check fails when the first claim is hidden from the second decision', async () => {
  const instance = openApp();
  enableRevives(instance);
  const { open } = await openRevive(instance);
  const apply = revive.applyHallEvent;
  const pending: Parameters<typeof apply>[] = [];
  vi.spyOn(revive, 'applyHallEvent').mockImplementation((state, event) => {
    if (event.type !== 'revive_claimed') {
      apply(state, event);
      return;
    }
    // Keep the real SQLite commits but delay making either claim visible
    // until both requests have decided against the same open call.
    pending.push([state, event]);
    if (pending.length === 2) {
      for (const args of pending) apply(...args);
    }
  });

  const race = await raceClaims(instance, open.reviveId);
  expect(race.replies.map((reply) => reply.statusCode)).toEqual([200, 200]);
  expect(race.rows.map((row) => row.body)).toEqual(expect.arrayContaining(race.requests));
  expect(() => checkClaimRace(race)).toThrow('one committed recruit claim');
});

it('P2: a connection cut after commit loses the reply but both retries recover it after restart', async () => {
  const instance = openApp(undefined, true);
  const run = await playedRun(instance);
  const base = await instance.app.fastify.listen({ host: '127.0.0.1', port: 0 });
  await expect(fetch(`${base}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(run),
    signal: AbortSignal.timeout(3000),
  })).rejects.toMatchObject({ cause: { code: 'UND_ERR_SOCKET' } });
  const committed = instance.store.findByKey(`run:${run.runId}`);
  expect(committed).toMatchObject({ type: 'run_accepted', outcome: { status: 200 } });
  await closeApp(instance);

  const restarted = openApp(instance.dir);
  expect(await checkRunRace(restarted, run)).toEqual(committed?.outcome?.body);
});
