// What every route gets from buildApp.
import type { FastifyReply } from 'fastify';
import type { AccessStore } from './access';
import type { Env } from './env';
import type { LoadedPack } from './files';
import type { HallState } from './hall/revive';
import type { Tower } from './hall/tower';
import type { GoogleEndpoints } from './routes/auth';
import type { State } from './state';
import type { EventStore, NewEvent, StoredEvent } from './store';

export interface Runtime {
  startedAt: number;
  /** Rejected commands since the process started; memory only (ugovor, section 8). */
  rejected: number;
}

export interface Ctx {
  env: Env;
  store: EventStore;
  state: State;
  /** Revives and booth entries (task 06); built from the same events as state. */
  hall: HallState;
  /** Positions for the tower; memory only (task 06). */
  tower: Tower;
  packs: Map<string, LoadedPack>;
  now: () => number;
  /** Appends an event and applies it to the state; the only way to change state. */
  record: (e: NewEvent) => StoredEvent;
  runtime: Runtime;
  /** Admins, sign-ins and iPad links (task 10); outside the event table. */
  access: AccessStore;
  /** Google's endpoints; tests put a local fake here. */
  google: GoogleEndpoints;
}

/** Error body of the contract (ugovor, section 1, "Greške"). */
export function fail(reply: FastifyReply, status: number, error: string, message: string, extra: Record<string, unknown> = {}) {
  return reply.code(status).send({ error, message, ...extra });
}
