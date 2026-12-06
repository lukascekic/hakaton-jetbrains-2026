// Admin sign-in, admins and iPad links (task 10, contract v5, section 8),
// through app.fastify.inject, with a fake Google token endpoint and no network.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PENDING, PENDING_MS, SESSION_MS } from '../src/access';
import { buildApp } from '../src/app';
import { DEV_OWNER_EMAIL, readEnv } from '../src/env';
import type { GoogleEndpoints } from '../src/routes/auth';
import { DEFAULT_SETTINGS, hourBoundary, hourOf } from '../src/state';
import { EventStore } from '../src/store';

const ORIGIN = 'https://game.example';
/** Packs from the repo, also when the tests run from server/ (npm test). */
const CONTENT_DIR = fileURLToPath(new URL('../../content', import.meta.url));
const CLIENT_ID = 'cid.apps.googleusercontent.com';
const OWNER = 'owner@gmail.com';
const OP_KEY = 'machine-key-for-tools-123';
const dirs: string[] = [];
const stores: EventStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) {
    try { s.close(); } catch { /* already closed */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Claims { [k: string]: unknown }
/** A fake token endpoint: the test decides which claims the next ID token carries. */
function fakeGoogle() {
  const g = {
    next: null as Claims | ((p: URLSearchParams) => Claims) | null,
    status: 200,
    seen: [] as URLSearchParams[],
    endpoints: null as unknown as GoogleEndpoints,
  };
  g.endpoints = {
    authUrl: 'https://accounts.example/auth',
    tokenUrl: 'https://accounts.example/token',
    fetch: async (_url, init) => {
      const p = new URLSearchParams(String(init?.body));
      g.seen.push(p);
      if (g.status !== 200) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: g.status });
      const c = typeof g.next === 'function' ? g.next(p) : g.next;
      const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
      return new Response(JSON.stringify({ id_token: `${part({ alg: 'RS256' })}.${part(c)}.sig` }), { status: 200 });
    },
  };
  return g;
}

interface Clock { t: number }
function makeApp(opts: { dir?: string; clock?: Clock; google?: boolean; owner?: string } = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'hakaton-access-'));
  if (!opts.dir) dirs.push(dir);
  const clock = opts.clock ?? { t: 1_800_000_000_000 };
  const env = readEnv({
    DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), CONTENT_DIR, PUBLIC_URL: ORIGIN, OPERATOR_KEY: OP_KEY,
    ...(opts.google === false ? {} : { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'example-google-secret' }),
    OWNER_EMAIL: opts.owner ?? (opts.google === false ? DEV_OWNER_EMAIL : OWNER),
  });
  const store = new EventStore(join(dir, 'events.sqlite'));
  stores.push(store);
  const google = fakeGoogle();
  const app = buildApp({ env, store, now: () => clock.t, google: google.endpoints });
  return { app, store, env, clock, dir, google };
}
type Made = ReturnType<typeof makeApp>;

const cookieOf = (setCookie: string | string[] | undefined, name: string): string | null => {
  for (const c of ([] as string[]).concat(setCookie ?? [])) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(c);
    if (m) return m[1]!;
  }
  return null;
};

/** Runs the whole sign-in: /login, then Google answers with these claims, then /callback. Returns the callback reply. */
async function signIn(m: Made, claims: (nonce: string) => Claims) {
  const start = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
  expect(start.statusCode).toBe(302);
  const to = new URL(start.headers.location as string);
  const state = to.searchParams.get('state')!;
  const nonce = to.searchParams.get('nonce')!;
  m.google.next = claims(nonce);
  const login = cookieOf(start.headers['set-cookie'], 'op_login')!;
  return m.app.fastify.inject({ method: 'GET', url: `/api/op/callback?code=c-${randomUUID()}&state=${state}`, headers: { cookie: `op_login=${login}` } });
}
const good = (email: string, sub: string, extra: Claims = {}) => (nonce: string): Claims => ({
  iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(1_800_000_000_000 / 1000) + 3600,
  nonce, sub, email, email_verified: true, ...extra,
});
const sessionOf = (res: { headers: Record<string, unknown> }) => cookieOf(res.headers['set-cookie'] as string[], 'op_session');
const asAdmin = (t: string, extra: Record<string, string> = {}) => ({ cookie: `op_session=${t}`, origin: ORIGIN, ...extra });
const json = { 'content-type': 'application/json' };
const call = (m: Made, method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, body?: unknown) =>
  m.app.fastify.inject({ method, url, headers: { ...headers, ...(body === undefined ? {} : json) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });

describe('Google sign-in', () => {
  it('the login sends state, nonce and PKCE S256, and the callback signs the owner in', async () => {
    const m = makeApp();
    const start = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const to = new URL(start.headers.location as string);
    expect(to.origin + to.pathname).toBe('https://accounts.example/auth');
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/op/callback`);
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.get('scope')).toBe('openid email');
    expect(start.headers['cache-control']).toBe('no-store');
    expect(String(start.headers['set-cookie'])).toMatch(/op_login=.*HttpOnly; SameSite=Lax; Path=\/api\/op\/; Max-Age=600; Secure/);

    const done = await signIn(m, good(OWNER, 'sub-owner'));
    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toBe('/operator/');
    expect(done.headers['cache-control']).toBe('no-store');
    const t = sessionOf(done)!;
    expect(t).toBeTruthy();
    expect(String(done.headers['set-cookie'])).toMatch(/op_session=.*HttpOnly; SameSite=Lax; Path=\/api\/op\/; Max-Age=43200; Secure/);
    // The token exchange carried the PKCE verifier and the secret, and nothing of it is in the reply.
    expect(m.google.seen[0]!.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(m.google.seen[0]!.get('client_secret')).toBe('example-google-secret');
    const st = (await call(m, 'GET', '/api/op/state', asAdmin(t))).json();
    expect(st.me).toEqual({ email: OWNER, owner: true });
    expect(st.tabletLinks).toHaveLength(1);
    expect(st.tabletUrl).toBe(st.tabletLinks[0].url);
  });

  it.each([
    ['wrong aud', { aud: 'other-client' }],
    ['wrong iss', { iss: 'https://evil.example' }],
    ['expired', { exp: Math.floor(1_800_000_000_000 / 1000) - 1 }],
    ['wrong nonce', { nonce: 'nope' }],
    ['email not verified', { email_verified: false }],
  ])('refuses an ID token with %s', async (_name, bad) => {
    const m = makeApp();
    const res = await signIn(m, (n) => ({ ...good(OWNER, 'sub-owner')(n), ...bad }));
    expect(res.headers.location).toBe('/operator/#login=denied');
    expect(sessionOf(res)).toBeNull();
  });

  it('refuses a state from another browser, a used state, and an expired one', async () => {
    const m = makeApp();
    const start = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const state = new URL(start.headers.location as string).searchParams.get('state')!;
    m.google.next = good(OWNER, 'sub-owner')(new URL(start.headers.location as string).searchParams.get('nonce')!);
    const other = await call(m, 'GET', `/api/op/callback?code=x&state=${state}`, { cookie: 'op_login=someone-else' });
    expect(other.headers.location).toBe('/operator/#login=denied');
    const ok = await call(m, 'GET', `/api/op/callback?code=x&state=${state}`, { cookie: `op_login=${state}` });
    expect(sessionOf(ok)).toBeTruthy();
    const again = await call(m, 'GET', `/api/op/callback?code=x&state=${state}`, { cookie: `op_login=${state}` });
    expect(again.headers.location).toBe('/operator/#login=denied');

    const late = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const s2 = new URL(late.headers.location as string).searchParams.get('state')!;
    m.clock.t += PENDING_MS + 1;
    const expired = await call(m, 'GET', `/api/op/callback?code=x&state=${s2}`, { cookie: `op_login=${s2}` });
    expect(expired.headers.location).toBe('/operator/#login=denied');
  });

  it('only one of two callbacks with the same state uses it up', async () => {
    const m = makeApp();
    const start = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const to = new URL(start.headers.location as string);
    const state = to.searchParams.get('state')!;
    m.google.next = good(OWNER, 'sub-owner')(to.searchParams.get('nonce')!);
    const both = await Promise.all([1, 2].map(() => call(m, 'GET', `/api/op/callback?code=x&state=${state}`, { cookie: `op_login=${state}` })));
    expect(both.filter((r) => sessionOf(r))).toHaveLength(1);
  });

  it('a Google error, an unreachable endpoint or a refused code is a denied sign-in', async () => {
    const m = makeApp();
    const r1 = await call(m, 'GET', '/api/op/callback?error=access_denied&state=x', {});
    expect(r1.headers.location).toBe('/operator/#login=denied');
    m.google.status = 400;
    const r2 = await signIn(m, good(OWNER, 'sub-owner'));
    expect(r2.headers.location).toBe('/operator/#login=denied');
  });

  it('after the waiting sign-ins fill up, sign-in works again once they expire', async () => {
    const m = makeApp();
    for (let i = 0; i < MAX_PENDING; i += 1) expect((await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' })).statusCode).toBe(302);
    const full = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    expect(full.statusCode).toBe(429);
    m.clock.t += PENDING_MS + 1;
    expect((await signIn(m, good(OWNER, 'sub-owner'))).headers.location).toBe('/operator/');
  });
});

describe('who may enter (challenge 10, finding 3)', () => {
  it('only Gmail, or Workspace with hd; never another address, even if verified', async () => {
    const m = makeApp();
    const owner = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    for (const email of ['ana@firma.rs', 'stud@uni.edu.rs']) {
      expect((await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email })).statusCode).toBe(200);
    }
    const outside = await signIn(m, good('ana@firma.rs', 'sub-ana'));
    expect(outside.headers.location).toBe('/operator/#login=denied');
    const workspace = await signIn(m, good('stud@uni.edu.rs', 'sub-stud', { hd: 'uni.edu.rs' }));
    expect(workspace.headers.location).toBe('/operator/');
    const wrongHd = await signIn(m, good('ana@firma.rs', 'sub-ana', { hd: 'other.rs' }));
    expect(wrongHd.headers.location).toBe('/operator/#login=denied');
  });

  it('an address not on the list is refused', async () => {
    const m = makeApp();
    expect((await signIn(m, good('stranger@gmail.com', 'sub-x'))).headers.location).toBe('/operator/#login=denied');
  });

  it('the first sign-in binds sub; another Google account with the same address is refused', async () => {
    const m = makeApp();
    expect((await signIn(m, good(OWNER, 'sub-owner'))).headers.location).toBe('/operator/');
    expect((await signIn(m, good(OWNER, 'sub-impostor'))).headers.location).toBe('/operator/#login=denied');
    expect((await signIn(m, good(OWNER, 'sub-owner'))).headers.location).toBe('/operator/');
  });

  it('of two first sign-ins with different sub for one new address, only one binds', async () => {
    const m = makeApp();
    const owner = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email: 'jana@gmail.com' });
    const a = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const b = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const sa = new URL(a.headers.location as string).searchParams;
    const sb = new URL(b.headers.location as string).searchParams;
    m.google.next = (p) => (p.get('code') === 'A' ? good('jana@gmail.com', 'sub-1')(sa.get('nonce')!) : good('jana@gmail.com', 'sub-2')(sb.get('nonce')!));
    const [ra, rb] = await Promise.all([
      call(m, 'GET', `/api/op/callback?code=A&state=${sa.get('state')}`, { cookie: `op_login=${sa.get('state')}` }),
      call(m, 'GET', `/api/op/callback?code=B&state=${sb.get('state')}`, { cookie: `op_login=${sb.get('state')}` }),
    ]);
    expect([ra, rb].filter((r) => sessionOf(r))).toHaveLength(1);
  });

  it('an admin removed while their sign-in waits for Google does not get in', async () => {
    const m = makeApp();
    const owner = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email: 'jana@gmail.com' });
    const start = await m.app.fastify.inject({ method: 'GET', url: '/api/op/login' });
    const q = new URL(start.headers.location as string).searchParams;
    expect((await call(m, 'POST', '/api/op/admins/remove', asAdmin(owner), { email: 'jana@gmail.com' })).statusCode).toBe(200);
    m.google.next = good('jana@gmail.com', 'sub-jana')(q.get('nonce')!);
    const res = await call(m, 'GET', `/api/op/callback?code=x&state=${q.get('state')}`, { cookie: `op_login=${q.get('state')}` });
    expect(res.headers.location).toBe('/operator/#login=denied');
  });
});

describe('admins and sign-ins', () => {
  it('a removed admin loses access at once, also for a command accepted before; a signed-in admin gets the stored outcome', async () => {
    const m = makeApp();
    const owner = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email: 'jana@gmail.com' });
    const jana = sessionOf(await signIn(m, good('jana@gmail.com', 'sub-jana')))!;
    const change = { changeId: randomUUID(), settings: { ...DEFAULT_SETTINGS, difficulty: 3 } };
    const first = await call(m, 'PUT', '/api/op/settings', asAdmin(jana), change);
    expect(first.statusCode).toBe(200);
    const events = m.store.readAll().length;
    expect((await call(m, 'POST', '/api/op/admins/remove', asAdmin(owner), { email: 'jana@gmail.com' })).statusCode).toBe(200);
    expect((await call(m, 'PUT', '/api/op/settings', asAdmin(jana), change)).statusCode).toBe(401);
    expect((await call(m, 'POST', '/api/op/reset', asAdmin(jana), { changeId: randomUUID() })).statusCode).toBe(401);
    const again = await call(m, 'PUT', '/api/op/settings', asAdmin(owner), change);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(m.store.readAll().length).toBe(events);
  });

  it('the owner cannot be removed through the API; unknown admins are 404; bad addresses 400', async () => {
    const m = makeApp();
    const owner = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email: 'Jana@Gmail.com ' });
    const jana = sessionOf(await signIn(m, good('jana@gmail.com', 'sub-jana')))!;
    const res = await call(m, 'POST', '/api/op/admins/remove', asAdmin(jana), { email: OWNER });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('owner');
    expect((await call(m, 'POST', '/api/op/admins/remove', asAdmin(jana), { email: 'nobody@gmail.com' })).statusCode).toBe(404);
    expect((await call(m, 'POST', '/api/op/admins', asAdmin(jana), { email: 'not an address' })).statusCode).toBe(400);
    const list = (await call(m, 'GET', '/api/op/admins', asAdmin(jana))).json();
    expect(list.admins).toEqual([
      { email: OWNER, owner: true, signedIn: true },
      { email: 'jana@gmail.com', owner: false, signedIn: true },
    ]);
  });

  it('a sign-in survives a restart and an event reset, and ends after 12 h or on sign-out', async () => {
    const m = makeApp();
    const t = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    expect((await call(m, 'POST', '/api/op/reset', asAdmin(t), { changeId: randomUUID() })).statusCode).toBe(200);
    const store2 = new EventStore(join(m.dir, 'events.sqlite'));
    stores.push(store2);
    const m2 = { ...m, store: store2, app: buildApp({ env: m.env, store: store2, now: () => m.clock.t, google: m.google.endpoints }) };
    const st = (await call(m2, 'GET', '/api/op/state', asAdmin(t))).json();
    expect(st.me.email).toBe(OWNER);
    expect(st.tabletLinks).toHaveLength(1);
    m.clock.t += SESSION_MS;
    expect((await call(m2, 'GET', '/api/op/state', asAdmin(t))).statusCode).toBe(401);
    const t2 = m2.app.access.newSession(OWNER, m.clock.t);
    expect((await call(m2, 'POST', '/api/op/logout', asAdmin(t2), {})).statusCode).toBe(200);
    expect((await call(m2, 'GET', '/api/op/state', asAdmin(t2))).statusCode).toBe(401);
  });

  it('a change signed in by cookie must come from our own page', async () => {
    const m = makeApp();
    const t = m.app.access.newSession(OWNER, m.clock.t);
    const res = await call(m, 'POST', '/api/op/reset', { cookie: `op_session=${t}`, origin: 'https://evil.example' }, { changeId: randomUUID() });
    expect(res.statusCode).toBe(403);
    expect((await call(m, 'POST', '/api/op/reset', { cookie: `op_session=${t}` }, { changeId: randomUUID() })).statusCode).toBe(403);
    expect(m.store.readAll().filter((e) => e.type === 'event_reset')).toHaveLength(0);
  });
});

describe('the owner is written once (challenge 10, finding 4)', () => {
  it('a restart with another OWNER_EMAIL refuses to start and adds no admin; a normal restart keeps the owner', async () => {
    const m = makeApp();
    const t = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    const store2 = new EventStore(join(m.dir, 'events.sqlite'));
    stores.push(store2);
    const other = readEnv({ ...{ DATA_DIR: m.dir, STATIC_DIR: join(m.dir, 'none'), PUBLIC_URL: ORIGIN }, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 's', OWNER_EMAIL: 'thief@gmail.com' });
    expect(() => buildApp({ env: other, store: store2, now: () => m.clock.t })).toThrow(/OWNER_EMAIL does not match/);
    const again = buildApp({ env: m.env, store: store2, now: () => m.clock.t, google: m.google.endpoints });
    expect(again.access.admin('thief@gmail.com')).toBeNull();
    expect(again.access.session(t, m.clock.t)).toMatchObject({ email: OWNER, owner: true });
  });
});

describe('the machine key (OPERATOR_KEY) is read-only (kaludev\'s decision, task 10)', () => {
  it('reads the state without links or admin, and the export; nothing else', async () => {
    const m = makeApp();
    const bearer = { authorization: `Bearer ${OP_KEY}` };
    const st = await call(m, 'GET', '/api/op/state', bearer);
    expect(st.statusCode).toBe(200);
    expect(st.json().tabletUrl).toBeNull();
    expect(st.json()).not.toHaveProperty('tabletLinks');
    expect(st.json()).not.toHaveProperty('me');
    expect(st.body).not.toContain('/tablet/#k=');
    expect((await call(m, 'GET', '/api/op/export', bearer)).statusCode).toBe(200);
    const denied: [('GET' | 'POST' | 'PUT'), string, unknown][] = [
      ['PUT', '/api/op/settings', { changeId: randomUUID(), settings: DEFAULT_SETTINGS }],
      ['POST', '/api/op/reset', { changeId: randomUUID() }],
      ['POST', '/api/op/hide', { changeId: randomUUID(), playerId: randomUUID(), hidden: true }],
      ['GET', '/api/op/players', undefined],
      ['GET', '/api/op/admins', undefined],
      ['POST', '/api/op/admins', { email: 'x@gmail.com' }],
      ['POST', '/api/op/admins/remove', { email: OWNER }],
      ['POST', '/api/op/links', { label: 'x' }],
      ['POST', '/api/op/links/revoke', { id: 'a'.repeat(32) }],
      ['POST', '/api/op/logout', {}],
    ];
    for (const [method, url, body] of denied) {
      const res = await call(m, method, url, bearer, body);
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });
});

describe('iPad links (challenge 10, finding 2)', () => {
  it('a new link works, a revoked one is 401 at once, and neither DISPLAY_KEY nor the v4 key opens the page', async () => {
    const m = makeApp();
    const t = m.app.access.newSession(OWNER, m.clock.t);
    const made = (await call(m, 'POST', '/api/op/links', asAdmin(t), { label: 'MacBook' })).json();
    const key = new URL(made.url).hash.slice('#k='.length);
    const tablet = (k: string) => call(m, 'GET', '/api/tablet', { 'x-display-key': k });
    expect((await tablet(key)).statusCode).toBe(200);
    const st = (await call(m, 'GET', '/api/op/state', asAdmin(t))).json();
    expect(st.tabletUrl).toBe(made.url);
    expect(st.tabletLinks.map((l: { label: string }) => l.label)).toEqual(['MacBook', 'booth']);
    expect((await call(m, 'POST', '/api/op/links/revoke', asAdmin(t), { id: made.id })).statusCode).toBe(200);
    expect((await tablet(key)).statusCode).toBe(401);
    expect((await call(m, 'POST', '/api/op/links/revoke', asAdmin(t), { id: made.id })).statusCode).toBe(404);
    const { createHmac } = await import('node:crypto');
    const v4 = createHmac('sha256', m.env.eventSecret).update('display-key:v1').digest('hex').slice(0, 32);
    expect((await tablet(v4)).statusCode).toBe(401);
  });

  it('revoking every link leaves none; a restart does not make a new one', async () => {
    const m = makeApp();
    const t = m.app.access.newSession(OWNER, m.clock.t);
    const booth = m.app.access.links()[0]!;
    await call(m, 'POST', '/api/op/links/revoke', asAdmin(t), { id: booth.id });
    expect((await call(m, 'GET', '/api/op/state', asAdmin(t))).json().tabletUrl).toBeNull();
    const store2 = new EventStore(join(m.dir, 'events.sqlite'));
    stores.push(store2);
    expect(buildApp({ env: m.env, store: store2, now: () => m.clock.t }).access.links()).toHaveLength(0);
  });
});

describe('nothing about access in the export or the log', () => {
  it('the export has no address, sign-in or link key', async () => {
    const m = makeApp();
    const t = sessionOf(await signIn(m, good(OWNER, 'sub-owner')))!;
    await call(m, 'POST', '/api/op/admins', asAdmin(t), { email: 'jana@gmail.com' });
    const link = (await call(m, 'POST', '/api/op/links', asAdmin(t), { label: 'x' })).json();
    await call(m, 'POST', '/api/op/reset', asAdmin(t), { changeId: randomUUID() });
    const out = (await call(m, 'GET', '/api/op/export', asAdmin(t))).body;
    for (const secret of [OWNER, 'jana@gmail.com', 'sub-owner', t, new URL(link.url).hash.slice(3), link.id]) expect(out).not.toContain(secret);
  });

  it('development sign-in exists only without Google outside production; never in production', async () => {
    const dev = makeApp({ google: false });
    const res = await dev.app.fastify.inject({ method: 'GET', url: '/api/op/dev-login' });
    expect(res.statusCode).toBe(302);
    expect(dev.app.access.session(sessionOf(res)!, dev.clock.t)).toMatchObject({ email: DEV_OWNER_EMAIL, owner: true });
    expect((await dev.app.fastify.inject({ method: 'GET', url: '/api/op/login' })).headers.location).toBe('/api/op/dev-login');
    const withGoogle = makeApp();
    expect((await withGoogle.app.fastify.inject({ method: 'GET', url: '/api/op/dev-login' })).statusCode).toBe(404);
    const dir = mkdtempSync(join(tmpdir(), 'hakaton-access-prod-'));
    dirs.push(dir);
    const env = readEnv({
      NODE_ENV: 'production', DATA_DIR: dir, STATIC_DIR: join(dir, 'none'), PUBLIC_URL: ORIGIN, OPERATOR_KEY: OP_KEY,
      EVENT_SECRET: 'e'.repeat(40), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'g', OWNER_EMAIL: OWNER,
    });
    const store = new EventStore(join(dir, 'events.sqlite'));
    stores.push(store);
    const prod = buildApp({ env, store, now: () => 1_800_000_000_000 });
    expect((await prod.fastify.inject({ method: 'GET', url: '/api/op/dev-login' })).statusCode).toBe(404);
  });
});

describe('review 10 A — machine reads at an hour boundary', () => {
  it.each(['/api/op/state', '/api/op/export'])('%s does not append an event for the machine caller', async (url) => {
    const m = makeApp();
    const hour = hourOf(m.clock.t);
    const playerId = randomUUID();
    const runId = randomUUID();
    m.app.record({
      ts: m.clock.t,
      key: `run:${runId}`,
      epoch: m.app.state.epoch,
      type: 'run_accepted',
      body: { playerId, runId, nick: 'Test' },
      outcome: {
        status: 200,
        body: { epoch: m.app.state.epoch, hour, height: 100, verify: 'replay', mismatch: false },
      },
    });
    m.clock.t = hourBoundary(hour);
    const before = m.store.readAll().map((event) => event.type);

    const response = await call(m, 'GET', url, { authorization: `Bearer ${OP_KEY}` });

    expect(response.statusCode).toBe(200);
    expect(m.store.readAll().map((event) => event.type)).toEqual(before);
  });
});

describe('review 10 A1 — the machine view shows the winner hour_final will record', () => {
  it('before any write the machine shows the same winner the next admin read writes', async () => {
    const m = makeApp();
    const hour = hourOf(m.clock.t);
    const playerId = randomUUID();
    const runId = randomUUID();
    m.app.record({
      ts: m.clock.t, key: `run:${runId}`, epoch: m.app.state.epoch, type: 'run_accepted',
      body: { playerId, runId, nick: 'Test' },
      outcome: { status: 200, body: { epoch: m.app.state.epoch, hour, height: 100, verify: 'replay', mismatch: false } },
    });
    m.clock.t = hourBoundary(hour);
    const machine = (await call(m, 'GET', '/api/op/state', { authorization: `Bearer ${OP_KEY}` })).json();
    const seen = machine.hours.find((h: { hour: number }) => h.hour === hour);
    expect(seen.final).toBe(true);
    expect(m.store.readAll().filter((e) => e.type === 'hour_final')).toHaveLength(0);
    const t = m.app.access.newSession(OWNER, m.clock.t);
    const admin = (await call(m, 'GET', '/api/op/state', asAdmin(t))).json();
    const finals = m.store.readAll().filter((e) => e.type === 'hour_final');
    expect(finals).toHaveLength(1);
    const stored = (finals[0]!.body as { winner: { playerId: string; nick: string; height: number } | null }).winner;
    const shown = stored ? { playerId: stored.playerId, nick: stored.nick, height: stored.height } : null;
    // Same winner before the write (machine, computed) and after it (stored), whatever the rules make it.
    expect(seen.winner).toEqual(shown);
    expect(admin.hours.find((h: { hour: number }) => h.hour === hour).winner).toEqual(shown);
  });
});

describe('review 10 B — privacy across errors and backup restore', () => {
  // Review 10, B1 and B2: risk accepted by kaludev for the submission ("samo blockere"); kept as the reproduction for the fix.
  it.skip('does not record callback query values in the application log', async () => {
    const m = makeApp();
    const marker = 'review-b-private-marker';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await call(m, 'GET', `/api/op/callback?error=${marker}`, {});
      expect(response.headers.location).toBe('/operator/#login=denied');
      expect(log.mock.calls.flat().join(' ')).not.toContain(marker);
    } finally {
      log.mockRestore();
    }
  });

  it.skip('keeps previously revoked access out of a restored backup', async () => {
    const m = makeApp();
    const owner = m.app.access.newSession(OWNER, m.clock.t);
    const email = 'backup-review@gmail.com';
    await call(m, 'POST', '/api/op/admins', asAdmin(owner), { email });
    const member = sessionOf(await signIn(m, good(email, 'sub-backup-review')))!;
    const link = (await call(m, 'POST', '/api/op/links', asAdmin(owner), { label: 'Backup review' })).json();
    const tabletHeaders = { 'x-display-key': new URL(link.url).hash.slice(3) };
    const snapshot = mkdtempSync(join(tmpdir(), 'hakaton-access-snapshot-'));
    dirs.push(snapshot);
    copyFileSync(join(m.dir, 'events.sqlite'), join(snapshot, 'events.sqlite'));

    expect((await call(m, 'POST', '/api/op/admins/remove', asAdmin(owner), { email })).statusCode).toBe(200);
    expect((await call(m, 'POST', '/api/op/links/revoke', asAdmin(owner), { id: link.id })).statusCode).toBe(200);
    expect((await call(m, 'GET', '/api/op/state', asAdmin(member))).statusCode).toBe(401);
    expect((await call(m, 'GET', '/api/tablet', tabletHeaders)).statusCode).toBe(401);

    // restore-data replaces the entire file before restarting the same image.
    const restored = makeApp({ dir: snapshot, clock: m.clock });
    expect.soft((await call(restored, 'GET', '/api/op/state', asAdmin(member))).statusCode).toBe(401);
    expect.soft((await call(restored, 'GET', '/api/tablet', tabletHeaders)).statusCode).toBe(401);
  });
});
