// The event table (ugovor, section 12): one SQLite table, rows are only
// added. Three operations: append, find by action key, read all.
// node:sqlite is synchronous, so a command is handled from "is this key
// known" to "state changed" without giving the event loop away.
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export interface NewEvent {
  ts: number;
  type: string;
  key: string | null;
  epoch: number;
  body: unknown;
  outcome: { status: number; body: unknown } | null;
}
export interface StoredEvent extends NewEvent { id: number }

interface Row { id: number; ts: number; type: string; key: string | null; epoch: number; body: string; outcome: string | null }

const toEvent = (r: Row): StoredEvent => ({
  id: Number(r.id),
  ts: Number(r.ts),
  type: r.type,
  key: r.key,
  epoch: Number(r.epoch),
  body: JSON.parse(r.body),
  outcome: r.outcome === null ? null : JSON.parse(r.outcome),
});

export class EventStore {
  /** Shared with the access tables (task 10), which live in the same file but never in `events`. */
  readonly db: DatabaseSync;
  private readonly insert: StatementSync;
  private readonly byKey: StatementSync;
  private readonly all: StatementSync;

  /**
   * @param afterCommit called after every committed event that has an action
   *   key; the fault switch FAULT_EXIT_AFTER_COMMIT uses it (check P3).
   */
  constructor(file: string, private readonly afterCommit?: (e: StoredEvent) => void) {
    this.db = new DatabaseSync(file);
    // Default rollback journal, and a full sync on every commit: a reply is
    // sent only after its event is on disk (I1). The backup container opens
    // this file read-only; WAL would need write access for recovery.
    this.db.exec('PRAGMA synchronous = FULL');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      type TEXT NOT NULL,
      key TEXT UNIQUE,
      epoch INTEGER NOT NULL,
      body TEXT NOT NULL,
      outcome TEXT
    )`);
    this.insert = this.db.prepare('INSERT INTO events (ts, type, key, epoch, body, outcome) VALUES (?, ?, ?, ?, ?, ?)');
    this.byKey = this.db.prepare('SELECT * FROM events WHERE key = ?');
    this.all = this.db.prepare('SELECT * FROM events ORDER BY id');
  }

  /** Appends one event; returns only after COMMIT (autocommit, synchronous=FULL). */
  append(e: NewEvent): StoredEvent {
    const r = this.insert.run(e.ts, e.type, e.key, e.epoch, JSON.stringify(e.body), e.outcome === null ? null : JSON.stringify(e.outcome));
    const stored: StoredEvent = { ...e, id: Number(r.lastInsertRowid) };
    if (stored.key !== null) this.afterCommit?.(stored);
    return stored;
  }

  findByKey(key: string): StoredEvent | null {
    const row = this.byKey.get(key) as Row | undefined;
    return row ? toEvent(row) : null;
  }

  readAll(): StoredEvent[] {
    return (this.all.all() as unknown as Row[]).map(toEvent);
  }

  close(): void {
    this.db.close();
  }
}
