// Admin sign-in, admins and iPad links (task 10, contract v5, section 8).
//
// Sign-in is Google's OpenID Connect authorization code flow, done by the
// server: state, PKCE and nonce; the ID token comes straight from Google's
// token endpoint over HTTPS with the client secret, so its signature is not
// checked (Google, "OpenID Connect"), but iss, aud, exp and nonce are.
// The panel never sees a token: the server keeps a sign-in cookie that only
// it can read.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { AdminBody, LinkBody, RevokeLinkBody, type AdminsResponse, type TabletLink } from '@hakaton/contract';
import type { Admin, Identity } from '../access';
import { SESSION_MS, PENDING_MS } from '../access';
import { fail, type Ctx } from '../ctx';
import { googleOn, normalEmail } from '../env';
import { safeEqual } from '../sign';

export interface GoogleEndpoints {
  authUrl: string;
  tokenUrl: string;
  fetch: typeof fetch;
}

export const GOOGLE: GoogleEndpoints = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  fetch: (input, init) => fetch(input, init),
};

const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const SESSION_COOKIE = 'op_session';
const LOGIN_COOKIE = 'op_login';

export function cookies(req: FastifyRequest): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

function cookie(ctx: Ctx, name: string, value: string, maxAgeSec: number): string {
  const secure = ctx.env.publicUrl.startsWith('https://') ? '; Secure' : '';
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/api/op/; Max-Age=${maxAgeSec}${secure}`;
}

export type Who = { kind: 'admin'; admin: Admin; token: string } | { kind: 'machine' };

/**
 * Who is asking: an admin by the sign-in cookie, or, only where `machine` is
 * allowed, the check tools by "Authorization: Bearer OPERATOR_KEY" (read-only
 * paths; kaludev's decision, task 10). A POST or PUT signed in by cookie must
 * come from our own page (Origin). Sends 401 or 403 and returns null otherwise;
 * this runs before any stored outcome is returned (processing order, step 2).
 */
export function gate(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, machine = false): Who | null {
  const t = cookies(req).get(SESSION_COOKIE);
  const admin = t ? ctx.access.session(t, ctx.now()) : null;
  if (admin && t) {
    if ((req.method === 'POST' || req.method === 'PUT') && req.headers.origin !== new URL(ctx.env.publicUrl).origin) {
      fail(reply, 403, 'origin', 'This change must come from the operator panel.');
      return null;
    }
    return { kind: 'admin', admin, token: t };
  }
  if (machine) {
    const m = typeof req.headers.authorization === 'string' ? /^Bearer (.+)$/.exec(req.headers.authorization) : null;
    if (m !== null && safeEqual(m[1]!, ctx.env.operatorKey)) return { kind: 'machine' };
  }
  fail(reply, 401, 'unauthorized', 'Sign in as an admin.');
  return null;
}

export function linkUrl(ctx: Ctx, id: string): string {
  return `${ctx.env.publicUrl}/tablet/#k=${ctx.access.keyFor(id)}`;
}

export function tabletLinks(ctx: Ctx): TabletLink[] {
  return ctx.access.links().map((l) => ({ id: l.id, label: l.label, url: linkUrl(ctx, l.id) }));
}

const b64url = (b: Buffer) => b.toString('base64url');

/** The claims of an ID token received directly from Google's token endpoint. */
function claimsOf(idToken: string): Record<string, unknown> | null {
  const part = idToken.split('.')[1];
  if (!part) return null;
  try {
    const c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return c !== null && typeof c === 'object' ? c as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function authRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { env } = ctx;
  const redirectUri = `${env.publicUrl}/api/op/callback`;
  const denied = (reply: FastifyReply, why: string) => {
    // The reason goes to the server log only; never a code, token or address.
    console.error(`admin sign-in refused: ${why}`);
    return reply.header('set-cookie', cookie(ctx, LOGIN_COOKIE, '', 0)).redirect('/operator/#login=denied');
  };

  fastify.get('/api/op/login', async (_req, reply) => {
    if (!googleOn(env)) return reply.redirect('/api/op/dev-login');
    const p = ctx.access.startLogin(ctx.now());
    if (!p) return fail(reply, 429, 'busy', 'Too many sign-ins are waiting; try again in a few minutes.');
    const challenge = b64url(createHash('sha256').update(p.verifier).digest());
    const q = new URLSearchParams({
      client_id: env.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state: p.state,
      nonce: p.nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return reply.header('set-cookie', cookie(ctx, LOGIN_COOKIE, p.state, PENDING_MS / 1000)).redirect(`${ctx.google.authUrl}?${q.toString()}`);
  });

  fastify.get<{ Querystring: Record<string, string | undefined> }>('/api/op/callback', async (req, reply) => {
    const { code, state, error } = req.query;
    if (typeof error === 'string') return denied(reply, `Google answered ${error.slice(0, 40)}`);
    if (typeof code !== 'string' || typeof state !== 'string') return denied(reply, 'no code or state');
    const mine = cookies(req).get(LOGIN_COOKIE);
    if (!mine || !safeEqual(mine, state)) return denied(reply, 'state does not match this browser');
    const pending = ctx.access.consumeLogin(state, ctx.now());
    if (!pending) return denied(reply, 'unknown, used or expired state');

    let res: Response;
    try {
      res = await ctx.google.fetch(ctx.google.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.googleClientId,
          client_secret: env.googleClientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: pending.verifier,
        }).toString(),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      return denied(reply, 'Google token endpoint not reachable');
    }
    const body = await res.json().catch(() => null) as { id_token?: unknown; error?: unknown } | null;
    if (!res.ok || !body || typeof body.id_token !== 'string') {
      return denied(reply, `token endpoint said ${res.status} ${typeof body?.error === 'string' ? body.error.slice(0, 40) : ''}`);
    }
    const c = claimsOf(body.id_token);
    if (!c) return denied(reply, 'unreadable ID token');
    if (typeof c.iss !== 'string' || !GOOGLE_ISSUERS.has(c.iss)) return denied(reply, 'wrong issuer');
    if (c.aud !== env.googleClientId) return denied(reply, 'wrong audience');
    if (typeof c.exp !== 'number' || c.exp * 1000 <= ctx.now()) return denied(reply, 'expired ID token');
    if (typeof c.nonce !== 'string' || !safeEqual(c.nonce, pending.nonce)) return denied(reply, 'wrong nonce');
    if (typeof c.sub !== 'string' || c.sub === '' || typeof c.email !== 'string') return denied(reply, 'no sub or email');
    const id: Identity = { sub: c.sub, email: c.email, emailVerified: c.email_verified === true, hd: typeof c.hd === 'string' ? c.hd : null };
    const done = ctx.access.completeLogin(id, ctx.now());
    if (!done) return denied(reply, 'not an admin, or an address Google does not vouch for');
    return reply
      .header('set-cookie', [cookie(ctx, SESSION_COOKIE, done.token, SESSION_MS / 1000), cookie(ctx, LOGIN_COOKIE, '', 0)])
      .redirect('/operator/');
  });

  // Development sign-in: only outside production and only without Google settings; in production the path does not exist.
  if (!env.production && !googleOn(env)) {
    fastify.get('/api/op/dev-login', async (_req, reply) => {
      const t = ctx.access.newSession(env.ownerEmail, ctx.now());
      return reply.header('set-cookie', cookie(ctx, SESSION_COOKIE, t, SESSION_MS / 1000)).redirect('/operator/');
    });
  }

  fastify.post('/api/op/logout', async (req, reply) => {
    const w = gate(ctx, req, reply);
    if (!w) return reply;
    if (w.kind === 'admin') ctx.access.endSession(w.token);
    return reply.header('set-cookie', cookie(ctx, SESSION_COOKIE, '', 0)).send({ status: 'signed_out' });
  });

  fastify.get('/api/op/admins', async (req, reply): Promise<AdminsResponse | FastifyReply> => {
    if (!gate(ctx, req, reply)) return reply;
    return { admins: ctx.access.admins(ctx.now()) };
  });

  fastify.post<{ Body: AdminBody }>('/api/op/admins', { schema: { body: AdminBody } }, async (req, reply) => {
    const w = gate(ctx, req, reply);
    if (!w || w.kind !== 'admin') return reply;
    const email = normalEmail(req.body.email);
    if (!email) return fail(reply, 400, 'invalid', 'Not an email address.');
    ctx.access.addAdmin(email, w.admin.email, ctx.now());
    return { email, owner: ctx.access.admin(email)?.owner ?? false };
  });

  fastify.post<{ Body: AdminBody }>('/api/op/admins/remove', { schema: { body: AdminBody } }, async (req, reply) => {
    if (!gate(ctx, req, reply)) return reply;
    const email = normalEmail(req.body.email);
    const out = email ? ctx.access.removeAdmin(email) : 'not_found';
    if (out === 'owner') return fail(reply, 409, 'owner', 'The first admin cannot be removed from the panel.');
    if (out === 'not_found') return fail(reply, 404, 'not_found', 'No such admin.');
    return { email, removed: true };
  });

  fastify.post<{ Body: LinkBody }>('/api/op/links', { schema: { body: LinkBody } }, async (req, reply) => {
    if (!gate(ctx, req, reply)) return reply;
    const l = ctx.access.addLink(req.body.label.trim() || 'iPad', ctx.now());
    return { id: l.id, label: l.label, url: linkUrl(ctx, l.id) };
  });

  fastify.post<{ Body: RevokeLinkBody }>('/api/op/links/revoke', { schema: { body: RevokeLinkBody } }, async (req, reply) => {
    if (!gate(ctx, req, reply)) return reply;
    if (!ctx.access.revokeLink(req.body.id, ctx.now())) return fail(reply, 404, 'not_found', 'No such active link.');
    return { id: req.body.id, revoked: true };
  });
}
