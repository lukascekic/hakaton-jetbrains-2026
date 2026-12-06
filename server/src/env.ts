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
  operatorKey: string;
  eventSecret: string;
  displayKey: string;
  appVersion: string;
  faultExitAfterCommit: boolean;
  /** Check P2: with this probability a command's event is written and the connection is cut without a reply. */
  faultDropAfterCommit: number;
}

export const DEV_OPERATOR_KEY = 'dev-operator-key';
export const DEV_EVENT_SECRET = 'dev-event-secret-not-for-production';

/** First 32 hex characters of HMAC-SHA256(EVENT_SECRET, "display-key:v1"). */
export function deriveDisplayKey(eventSecret: string): string {
  return createHmac('sha256', eventSecret).update('display-key:v1').digest('hex').slice(0, 32);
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
 * The lines printed at start outside production. A key is shown only while it
 * is the development default; a key set from the environment is never printed
 * (review 06, finding B4).
 */
export function startupLines(env: Env): string[] {
  const devDisplay = env.displayKey === deriveDisplayKey(DEV_EVENT_SECRET);
  const devOperator = env.operatorKey === DEV_OPERATOR_KEY;
  return [
    `  game:     ${env.publicUrl}/`,
    devDisplay ? `  iPad:     ${env.publicUrl}/tablet/#k=${env.displayKey}` : `  iPad:     ${env.publicUrl}/tablet/  (key set from the environment, not shown; the panel has the link)`,
    devOperator ? `  operator: ${env.publicUrl}/operator/  (development key: ${env.operatorKey})` : `  operator: ${env.publicUrl}/operator/  (key set from the environment, not shown)`,
  ];
}

export function readEnv(src: NodeJS.ProcessEnv = process.env): Env {
  const production = src.NODE_ENV === 'production';
  const port = Number(src.PORT || 8080);
  const operatorKey = src.OPERATOR_KEY || (production ? '' : DEV_OPERATOR_KEY);
  const eventSecret = src.EVENT_SECRET || (production ? '' : DEV_EVENT_SECRET);
  const publicUrl = (src.PUBLIC_URL || (production ? '' : `http://localhost:${port}`)).replace(/\/+$/, '');

  if (production) {
    const problems: string[] = [];
    if (operatorKey.length < 16 || operatorKey === DEV_OPERATOR_KEY) problems.push('OPERATOR_KEY must be set, at least 16 characters');
    if (eventSecret.length < 32 || eventSecret === DEV_EVENT_SECRET) problems.push('EVENT_SECRET must be set, at least 32 characters');
    if (!isPlainHttpsOrigin(publicUrl)) problems.push('PUBLIC_URL must be https://<name>, without a path, query, fragment or user');
    if (src.DISPLAY_KEY && src.DISPLAY_KEY.length < 32) problems.push('DISPLAY_KEY, when set, must be at least 32 characters');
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
    displayKey: src.DISPLAY_KEY || deriveDisplayKey(eventSecret),
    appVersion: src.APP_VERSION || 'dev',
    faultExitAfterCommit: src.FAULT_EXIT_AFTER_COMMIT === '1',
    faultDropAfterCommit: Math.min(1, Math.max(0, Number(src.FAULT_DROP_AFTER_COMMIT) || 0)),
  };
}
