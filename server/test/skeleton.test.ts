// Skeleton tests (task 04, phase 0). Order 04-2 adds the route tests.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@hakaton/contract';
import { buildApp } from '../src/app';
import { DEV_EVENT_SECRET, displayKeyFor, readEnv } from '../src/env';
import { EventStore } from '../src/store';

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'hakaton-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeApp(dir = tempDir(), extra: Record<string, string> = {}) {
  const contentDir = fileURLToPath(new URL('../../content', import.meta.url));
  const env = readEnv({ DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR: contentDir, APP_VERSION: 'abc1234-drill', ...extra });
  const store = new EventStore(join(dir, 'events.sqlite'));
  return { app: buildApp({ env, store, now: () => 1_000_000 }), store, env };
}

describe('event store', () => {
  it('keeps events after the file is opened again, and refuses a repeated key', () => {
    const dir = tempDir();
    const s1 = new EventStore(join(dir, 'events.sqlite'));
    s1.append({ ts: 1, type: 'server_started', key: null, epoch: 1, body: { simVersion: 1 }, outcome: null });
    s1.append({ ts: 2, type: 'player_named', key: 'player:x', epoch: 1, body: { nick: 'A' }, outcome: { status: 200, body: {} } });
    expect(() => s1.append({ ts: 3, type: 'player_named', key: 'player:x', epoch: 1, body: {}, outcome: null })).toThrow();
    s1.close();
    const s2 = new EventStore(join(dir, 'events.sqlite'));
    expect(s2.readAll().map((e) => e.type)).toEqual(['server_started', 'player_named']);
    expect(s2.findByKey('player:x')?.body).toEqual({ nick: 'A' });
    s2.close();
  });
});

describe('http skeleton', () => {
  it('/healthz reports the build version as given and carries the contract headers', async () => {
    const { app, store } = makeApp();
    const res = await app.fastify.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, commit: 'abc1234-drill', contractVersion: CONTRACT_VERSION });
    expect(res.headers['x-contract-version']).toBe(String(CONTRACT_VERSION));
    expect(res.headers['cache-control']).toBe('no-store');
    store.close();
  });

  it('an unknown /api path is a contract error with headers', async () => {
    const { app, store } = makeApp();
    const res = await app.fastify.inject({ method: 'GET', url: '/api/nothing' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
    expect(res.headers['x-contract-version']).toBe(String(CONTRACT_VERSION));
    store.close();
  });

  it('serves the pack under its hash, and nothing under another hash', async () => {
    const { app, store } = makeApp();
    const pack = app.packs.get('kotlin')!;
    expect((await app.fastify.inject({ method: 'GET', url: pack.url })).statusCode).toBe(200);
    expect((await app.fastify.inject({ method: 'GET', url: '/content/kotlin.00000000.json' })).statusCode).toBe(404);
    store.close();
  });

  it('state is rebuilt from the table after a restart', () => {
    const dir = tempDir();
    const a = makeApp(dir);
    a.app.record({ ts: 1, type: 'server_started', key: null, epoch: 1, body: {}, outcome: null });
    a.store.close();
    const b = makeApp(dir);
    expect(b.app.state).toEqual(a.app.state);
    b.store.close();
  });
});

describe('settings', () => {
  it('refuses production with development values or without PUBLIC_URL', () => {
    expect(() => readEnv({ NODE_ENV: 'production' })).toThrow(/OPERATOR_KEY[\s\S]*EVENT_SECRET[\s\S]*PUBLIC_URL/);
    expect(() => readEnv({ NODE_ENV: 'production', OPERATOR_KEY: 'k'.repeat(16), EVENT_SECRET: 's'.repeat(32), PUBLIC_URL: 'http://x.example', GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'example-google-secret', OWNER_EMAIL: 'owner@gmail.com' })).toThrow(/PUBLIC_URL/);
    expect(readEnv({ NODE_ENV: 'production', OPERATOR_KEY: 'k'.repeat(16), EVENT_SECRET: 's'.repeat(32), PUBLIC_URL: 'https://x.example/', GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'example-google-secret', OWNER_EMAIL: 'owner@gmail.com' }).publicUrl).toBe('https://x.example');
  });
  it('a link\'s display key is stable, 32 hex characters, per link, and not the secret', () => {
    const id = 'a'.repeat(32);
    const k = displayKeyFor(DEV_EVENT_SECRET, id);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(displayKeyFor(DEV_EVENT_SECRET, id)).toBe(k);
    expect(displayKeyFor(DEV_EVENT_SECRET, 'b'.repeat(32))).not.toBe(k);
    expect(k).not.toContain(DEV_EVENT_SECRET);
  });
  it('production needs the Google client and the owner (task 10)', () => {
    const base = { NODE_ENV: 'production', OPERATOR_KEY: 'k'.repeat(16), EVENT_SECRET: 's'.repeat(32), PUBLIC_URL: 'https://x.example' };
    expect(() => readEnv(base)).toThrow(/GOOGLE_CLIENT_ID[\s\S]*OWNER_EMAIL/);
    expect(() => readEnv({ ...base, GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b' })).toThrow(/OWNER_EMAIL/);
    expect(readEnv({ ...base, GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', OWNER_EMAIL: ' Owner@Gmail.com ' }).ownerEmail).toBe('owner@gmail.com');
  });
});
