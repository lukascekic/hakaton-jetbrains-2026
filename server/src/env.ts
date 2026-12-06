// Settings from environment variables (docs/arhitektura.md, section 9).
// Without any variable the server runs for local development. Under
// NODE_ENV=production it refuses to start with development values.
import { createHmac } from 'node:crypto';
import { resolve } from 'node:path';

export interface Env {
  production: boolean;
  port: number;
  dataDir: string;
  staticDir: string;
  contentDir: string;
  publicUrl: string;
  /**
   * Machine key for the check tools: read-only on GET /api/op/state (machine view) and GET /api/op/export.
   * No person gets it; it stays in .env so a rollback to contract v4 still starts (task 10).
   */
  operatorKey: string;
  eventSecret: string;
  /** Google sign-in for admins (task 10). Empty outside production means: development sign-in. */
  googleClientId: string;
  googleClientSecret: string;
  /** The first admin, written once into the database and never removable from the panel. */
  ownerEmail: string;
  appVersion: string;
  faultExitAfterCommit: boolean;
  /** Check P2: with this probability a command's event is written and the connection is cut without a reply. */
  faultDropAfterCommit: number;
}

export const DEV_OPERATOR_KEY = 'dev-operator-key';
export const DEV_EVENT_SECRET = 'dev-event-secret-not-for-production';

export const DEV_OWNER_EMAIL = 'dev@localhost';

/**
 * The display key of one iPad link: first 32 hex characters of
 * HMAC-SHA256(EVENT_SECRET, "display-key:" + id). Link ids are 32 random hex
 * characters, so the key "display-key:v1" of contract v4 is never one of them.
 */
export function displayKeyFor(eventSecret: string, id: string): string {
  return createHmac('sha256', eventSecret).update(`display-key:${id}`).digest('hex').slice(0, 32);
}

/** Google sign-in is configured; otherwise, outside production, the development sign-in is used. */
export function googleOn(env: Env): boolean {
  return env.googleClientId !== '' && env.googleClientSecret !== '';
}

function isPlainHttpsOrigin(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password && value === u.origin;
  } catch {
    return false;
  }
}

/**
 * The lines printed at start outside production. Keys and sign-in links are
 * shown only while the development sign-in is on; nothing set from the
 * environment is printed (review 06, finding B4).
 */
export function startupLines(env: Env, booth: string | null): string[] {
  const dev = !googleOn(env);
  return [
    `  game:     ${env.publicUrl}/`,
    dev && booth ? `  iPad:     ${booth}` : `  iPad:     ${env.publicUrl}/tablet/  (the link is in the panel)`,
    dev ? `  operator: ${env.publicUrl}/api/op/dev-login  (development sign-in as ${env.ownerEmail})` : `  operator: ${env.publicUrl}/operator/  (sign in with Google)`,
  ];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$|^[^\s@]+@localhost$/;
/** Lower case, trimmed; null when it is not an address. */
export function normalEmail(value: string): string | null {
  const e = value.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export function readEnv(src: NodeJS.ProcessEnv = process.env): Env {
  const production = src.NODE_ENV === 'production';
  const port = Number(src.PORT || 8080);
  const operatorKey = src.OPERATOR_KEY || (production ? '' : DEV_OPERATOR_KEY);
  const eventSecret = src.EVENT_SECRET || (production ? '' : DEV_EVENT_SECRET);
  const googleClientId = (src.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (src.GOOGLE_CLIENT_SECRET || '').trim();
  const ownerEmail = normalEmail(src.OWNER_EMAIL || (production ? '' : DEV_OWNER_EMAIL));
  const publicUrl = (src.PUBLIC_URL || (production ? '' : `http://localhost:${port}`)).replace(/\/+$/, '');

  if (production) {
    const problems: string[] = [];
    if (operatorKey.length < 16 || operatorKey === DEV_OPERATOR_KEY) problems.push('OPERATOR_KEY must be set, at least 16 characters');
    if (eventSecret.length < 32 || eventSecret === DEV_EVENT_SECRET) problems.push('EVENT_SECRET must be set, at least 32 characters');
    if (!isPlainHttpsOrigin(publicUrl)) problems.push('PUBLIC_URL must be https://<name>, without a path, query, fragment or user');
    if (src.DISPLAY_KEY && src.DISPLAY_KEY.length < 32) problems.push('DISPLAY_KEY, when set, must be at least 32 characters');
    if (!googleClientId || !googleClientSecret) problems.push('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set (admin sign-in)');
    if (!ownerEmail) problems.push('OWNER_EMAIL must be set to the first admin\'s Google address');
    if (src.FAULT_DROP_AFTER_COMMIT || src.FAULT_EXIT_AFTER_COMMIT) problems.push('FAULT_* switches are for checks only, never on the public address');
    if (problems.length > 0) throw new Error(`refusing to start in production:\n  - ${problems.join('\n  - ')}`);
  }

  return {
    production,
    port,
    dataDir: resolve(src.DATA_DIR || 'data'),
    staticDir: resolve(src.STATIC_DIR || 'dist/web'),
    contentDir: resolve(src.CONTENT_DIR || 'content'),
    publicUrl,
    operatorKey,
    eventSecret,
    googleClientId,
    googleClientSecret,
    ownerEmail: ownerEmail ?? '',
    appVersion: src.APP_VERSION || 'dev',
    faultExitAfterCommit: src.FAULT_EXIT_AFTER_COMMIT === '1',
    faultDropAfterCommit: Math.min(1, Math.max(0, Number(src.FAULT_DROP_AFTER_COMMIT) || 0)),
  };
}
