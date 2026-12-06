// Who may use the operator panel (task 10, contract v5, section 8): admins who
// sign in with Google, their sign-ins, sign-ins still waiting for Google, and
// the iPad links. These tables live in the same SQLite file as the event table
// but never in it: the export and the replayed game state stay as they were
// (I4 is a rule for the game state), an admin's address can really be deleted,
// and a rollback to contract v4 simply does not read them.
import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { displayKeyFor } from './env';
import { safeEqual } from './sign';

export const SESSION_MS = 12 * 3600_000;
export const PENDING_MS = 10 * 60_000;
export const MAX_PENDING = 100;

export interface Admin { email: string; owner: boolean; sub: string | null }
export interface Pending { nonce: string; verifier: string }
export interface Link { id: string; label: string; createdTs: number }
/** What Google said about the person, after the ID token checks. */
export interface Identity { sub: string; email: string; emailVerified: boolean; hd: string | null }

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (bytes: number) => randomBytes(bytes).toString('base64url');

/**
 * Google is authoritative for this address only for Gmail and for a Workspace
 * domain named in `hd` (Google, "Verify the Google ID token"; kaludev's choice,
 * task 10). Any other address may have changed owner since the account was made.
 */
export function authoritative(id: Identity): boolean {
  if (!id.emailVerified) return false;
  const email = id.email.toLowerCase();
  if (email.endsWith('@gmail.com')) return true;
  return id.hd !== null && id.hd !== '' && email.endsWith(`@${id.hd.toLowerCase()}`);
}

export class AccessStore {
  constructor(private readonly db: DatabaseSync, private readonly eventSecret: string) {
    db.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS admins (
      email TEXT PRIMARY KEY,
      sub TEXT UNIQUE,
      owner INTEGER NOT NULL DEFAULT 0,
      added_by TEXT,
      added_ts INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, email TEXT NOT NULL, exp INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS login_pending (state TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, exp INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS tablet_links (id TEXT PRIMARY KEY, label TEXT NOT NULL, created_ts INTEGER NOT NULL, revoked_ts INTEGER)`);
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * The owner is written once, on the first start. Later starts must name the
   * same address; a different one is a configuration error and nothing is
   * rewritten (challenge 10, finding 4). The first iPad link is made once too.
   */
  init(ownerEmail: string, now: number): void {
    this.tx(() => {
      const stored = this.db.prepare(`SELECT v FROM meta WHERE k = 'owner_email'`).get() as { v: string } | undefined;
      if (stored && stored.v !== ownerEmail) {
        throw new Error(`OWNER_EMAIL does not match the stored owner of this database; set OWNER_EMAIL back to the first admin's address (deploy/README.md)`);
      }
      if (!stored) {
        this.db.prepare(`INSERT INTO meta (k, v) VALUES ('owner_email', ?)`).run(ownerEmail);
        this.db.prepare(`INSERT INTO admins (email, owner, added_by, added_ts) VALUES (?, 1, NULL, ?)
          ON CONFLICT(email) DO UPDATE SET owner = 1`).run(ownerEmail, now);
      }
      const links = this.db.prepare(`SELECT COUNT(*) AS n FROM tablet_links`).get() as { n: number };
      if (Number(links.n) === 0) {
        this.db.prepare(`INSERT INTO tablet_links (id, label, created_ts) VALUES (?, 'booth', ?)`).run(randomBytes(16).toString('hex'), now);
      }
    });
  }

  // ---- admins

  admins(now: number): { email: string; owner: boolean; signedIn: boolean }[] {
    const rows = this.db.prepare(`SELECT a.email, a.owner,
        EXISTS (SELECT 1 FROM sessions s WHERE s.email = a.email AND s.exp > ?) AS signed
      FROM admins a ORDER BY a.owner DESC, a.added_ts, a.email`).all(now) as { email: string; owner: number; signed: number }[];
    return rows.map((r) => ({ email: r.email, owner: Number(r.owner) === 1, signedIn: Number(r.signed) === 1 }));
  }

  admin(email: string): Admin | null {
    const r = this.db.prepare(`SELECT email, owner, sub FROM admins WHERE email = ?`).get(email) as { email: string; owner: number; sub: string | null } | undefined;
    return r ? { email: r.email, owner: Number(r.owner) === 1, sub: r.sub } : null;
  }

  addAdmin(email: string, by: string, now: number): void {
    this.db.prepare(`INSERT INTO admins (email, owner, added_by, added_ts) VALUES (?, 0, ?, ?) ON CONFLICT(email) DO NOTHING`).run(email, by, now);
  }

  /** The admin and every sign-in of theirs go in one transaction (recommend 10, GPT). */
  removeAdmin(email: string): 'removed' | 'owner' | 'not_found' {
    return this.tx(() => {
      const a = this.admin(email);
      if (!a) return 'not_found';
      if (a.owner) return 'owner';
      this.db.prepare(`DELETE FROM sessions WHERE email = ?`).run(email);
      this.db.prepare(`DELETE FROM admins WHERE email = ?`).run(email);
      return 'removed';
    });
  }

  // ---- sign-in

  /** Starts one Google sign-in; null when MAX_PENDING sign-ins are still waiting (expired ones are dropped first). */
  startLogin(now: number): ({ state: string } & Pending) | null {
    return this.tx(() => {
      this.db.prepare(`DELETE FROM login_pending WHERE exp <= ?`).run(now);
      const n = this.db.prepare(`SELECT COUNT(*) AS n FROM login_pending`).get() as { n: number };
      if (Number(n.n) >= MAX_PENDING) return null;
      const p = { state: token(24), nonce: token(24), verifier: token(48) };
      this.db.prepare(`INSERT INTO login_pending (state, nonce, verifier, exp) VALUES (?, ?, ?, ?)`).run(p.state, p.nonce, p.verifier, now + PENDING_MS);
      return p;
    });
  }

  /** Uses up a waiting sign-in exactly once; null if unknown, already used or expired. */
  consumeLogin(state: string, now: number): Pending | null {
    const r = this.db.prepare(`DELETE FROM login_pending WHERE state = ? RETURNING nonce, verifier, exp`).get(state) as { nonce: string; verifier: string; exp: number } | undefined;
    if (!r || Number(r.exp) <= now) return null;
    return { nonce: r.nonce, verifier: r.verifier };
  }

  /**
   * After Google answered: the permission check, the first binding of `sub`
   * and the new sign-in happen in one transaction, so a removal or a second
   * first sign-in in the meantime cannot be overwritten (challenge 10, finding 3).
   * Returns the sign-in token, or null when this person may not enter.
   */
  completeLogin(id: Identity, now: number): { token: string; email: string } | null {
    if (!authoritative(id)) return null;
    const email = id.email.trim().toLowerCase();
    return this.tx(() => {
      const bySub = this.db.prepare(`SELECT email FROM admins WHERE sub = ?`).get(id.sub) as { email: string } | undefined;
      let who: string;
      if (bySub) {
        who = bySub.email;
      } else {
        const a = this.admin(email);
        if (!a || a.sub !== null) return null;
        const r = this.db.prepare(`UPDATE admins SET sub = ? WHERE email = ? AND sub IS NULL`).run(id.sub, email);
        if (Number(r.changes) !== 1) return null;
        who = email;
      }
      return { token: this.newSession(who, now), email: who };
    });
  }

  /** A sign-in for an admin who is already known: development sign-in and tests. */
  newSession(email: string, now: number): string {
    const t = token(32);
    this.db.prepare(`DELETE FROM sessions WHERE exp <= ?`).run(now);
    this.db.prepare(`INSERT INTO sessions (id_hash, email, exp) VALUES (?, ?, ?)`).run(sha256(t), email, now + SESSION_MS);
    return t;
  }

  /** The admin behind a sign-in token: the sign-in exists, has not expired, and the admin is still on the list. */
  session(t: string, now: number): Admin | null {
    const r = this.db.prepare(`SELECT s.email, s.exp, a.owner, a.sub FROM sessions s JOIN admins a ON a.email = s.email WHERE s.id_hash = ?`)
      .get(sha256(t)) as { email: string; exp: number; owner: number; sub: string | null } | undefined;
    if (!r || Number(r.exp) <= now) return null;
    return { email: r.email, owner: Number(r.owner) === 1, sub: r.sub };
  }

  endSession(t: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE id_hash = ?`).run(sha256(t));
  }

  // ---- iPad links

  /** Active links, newest first. */
  links(): Link[] {
    const rows = this.db.prepare(`SELECT id, label, created_ts FROM tablet_links WHERE revoked_ts IS NULL ORDER BY created_ts DESC, rowid DESC`).all() as { id: string; label: string; created_ts: number }[];
    return rows.map((r) => ({ id: r.id, label: r.label, createdTs: Number(r.created_ts) }));
  }

  addLink(label: string, now: number): Link {
    const l = { id: randomBytes(16).toString('hex'), label, createdTs: now };
    this.db.prepare(`INSERT INTO tablet_links (id, label, created_ts) VALUES (?, ?, ?)`).run(l.id, l.label, l.createdTs);
    return l;
  }

  revokeLink(id: string, now: number): boolean {
    const r = this.db.prepare(`UPDATE tablet_links SET revoked_ts = ? WHERE id = ? AND revoked_ts IS NULL`).run(now, id);
    return Number(r.changes) === 1;
  }

  keyFor(id: string): string {
    return displayKeyFor(this.eventSecret, id);
  }

  /** Only a key of an active link opens the iPad page; DISPLAY_KEY and the v4 key do not (challenge 10, finding 2). */
  displayKeyOk(key: string): boolean {
    let ok = false;
    for (const l of this.links()) if (safeEqual(key, this.keyFor(l.id))) ok = true;
    return ok;
  }
}
