// The HTTP side: headers, errors, pages, packs, /healthz, and the /api routes
// (order 04-2), each in its own file under routes/, registered from buildApp.
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { CONTRACT_VERSION, HEADER_CONTRACT_VERSION, HEADER_SIM_VERSION, SMALL_BODY_LIMIT, type HealthResponse } from '@hakaton/contract';
import { SIM_VERSION } from '@hakaton/sim';
import type { Ctx } from './ctx';
import type { Env } from './env';
import { applyHallEvent, createHallState } from './hall/revive';
import { Tower } from './hall/tower';
import { CACHE_IMMUTABLE, loadPacks, loadStatic, type LoadedPack, type StaticFile } from './files';
import { AccessStore } from './access';
import { authRoutes, GOOGLE, type GoogleEndpoints } from './routes/auth';
import { opRoutes } from './routes/op';
import { opStateRoutes } from './routes/opState';
import { bankRoutes } from './routes/bank';
import { playerRoutes } from './routes/player';
import { serviceWorkerRoutes } from './routes/sw';
import { tableRoutes } from './routes/table';
import { reviveRoutes } from './routes/revive';
import { roundRoutes } from './routes/round';
import { runRoutes } from './routes/run';
import { tabletRoutes } from './routes/tablet';
import { applyEvent, createState, type State } from './state';
import type { EventStore, NewEvent, StoredEvent } from './store';
import { closeHours } from './table';

export interface AppDeps {
  env: Env;
  store: EventStore;
  now: () => number;
  /**
   * An event is on disk but applying it to the state in memory failed. The
   * default stops the process: the container starts it again and the state is
   * rebuilt from the table, so no read is ever served from a half-applied
   * state (plan decision 11; review 06, finding B3). Tests pass their own.
   */
  onApplyError?: (err: unknown, event: StoredEvent) => void;
  /** Google's endpoints for the admin sign-in; tests pass a local fake (task 10). */
  google?: GoogleEndpoints;
}

export interface App {
  fastify: FastifyInstance;
  state: State;
  packs: Map<string, LoadedPack>;
  /** Appends an event and applies it to the state; the only way to change state. */
  record: (e: NewEvent) => StoredEvent;
  /** Admins, sign-ins and iPad links (task 10). */
  access: AccessStore;
}

function stopProcess(err: unknown, event: StoredEvent): void {
  console.error(`event ${event.id} (${event.type}) is written but could not be applied; stopping so the state is rebuilt from the table`, err);
  process.exit(70);
}

export function buildApp({ env, store, now, onApplyError, google }: AppDeps): App {
  const startedAt = now();
  // Throws when OWNER_EMAIL is not the owner stored in this database (task 10, challenge finding 4).
  const access = new AccessStore(store.db, env.eventSecret);
  access.init(env.ownerEmail, startedAt);
  const state = createState();
  const hall = createHallState();
  for (const e of store.readAll()) {
    applyEvent(state, e);
    applyHallEvent(hall, e);
  }
  const record = (e: NewEvent): StoredEvent => {
    // From the write to the state change: any exception may come after the COMMIT (the
    // store has steps after it), so the state in memory can no longer be trusted. The
    // process stops and is rebuilt from the table (review 06, findings B3 and C2).
    // Handlers never write a key that is already there, so a failing write is never routine.
    let stored: StoredEvent | null = null;
    try {
      stored = store.append(e);
      applyEvent(state, stored);
      applyHallEvent(hall, stored);
    } catch (err) {
      (onApplyError ?? stopProcess)(err, stored ?? { ...e, id: -1 });
      throw err;
    }
    return stored;
  };

  const pages = loadStatic(env.staticDir);
  const packs = loadPacks(env.contentDir);
  const ctx: Ctx = { env, store, state, hall, tower: new Tower(), packs, now, record, runtime: { startedAt, rejected: 0 }, access, google: google ?? GOOGLE };
  // Hours whose boundary passed while the server was down get hour_final before the first request.
  closeHours(ctx);

  /** Events in the table when a request arrived; P2 cuts only replies whose command wrote one. */
  const eventsAtStart = new WeakMap<object, number>();
  const startedAtNs = new WeakMap<object, bigint>();

  const fastify = Fastify({
    logger: false,
    bodyLimit: SMALL_BODY_LIMIT,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
  });

  fastify.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') || req.url === '/api' || req.url.startsWith('/healthz')) {
      reply.header(HEADER_SIM_VERSION, String(SIM_VERSION));
      reply.header(HEADER_CONTRACT_VERSION, String(CONTRACT_VERSION));
      reply.header('Cache-Control', 'no-store');
    }
    eventsAtStart.set(req, state.events);
    startedAtNs.set(req, process.hrtime.bigint());
  });

  // Check P2 (ugovor, section 12): a command whose event was written loses its reply.
  fastify.addHook('onSend', async (req, reply, payload) => {
    // Criterion 3 of task 06 is measured on the server: time from the request reaching the app to the reply.
    const t0 = startedAtNs.get(req);
    if (t0 !== undefined && req.url.startsWith('/api/')) {
      reply.header('Server-Timing', `app;dur=${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2)}`);
    }
    const before = eventsAtStart.get(req);
    if (env.faultDropAfterCommit > 0 && (req.method === 'POST' || req.method === 'PUT') && req.url.startsWith('/api/')
      && reply.statusCode < 300 && before !== undefined && state.events > before && Math.random() < env.faultDropAfterCommit) {
      req.raw.socket?.destroy();
    }
    return payload;
  });

  fastify.addHook('onResponse', async (req, reply) => {
    // A rejected command leaves no event; only this memory counter (ugovor, section 8).
    if ((req.method === 'POST' || req.method === 'PUT') && req.url.startsWith('/api/') && reply.statusCode >= 400 && reply.statusCode < 500) {
      ctx.runtime.rejected += 1;
    }
  });

  fastify.setErrorHandler((err: FastifyError, _req, reply) => {
    if (err.validation || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || (err.statusCode === 400)) {
      return reply.code(400).send({ error: 'invalid', message: err.message });
    }
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || err.statusCode === 413) {
      return reply.code(413).send({ error: 'too_large', message: 'Body is larger than the limit.' });
    }
    console.error(err);
    return reply.code(503).send({ error: 'unavailable', message: 'Server cannot handle this now.' });
  });

  fastify.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found', message: 'Unknown path.' });
    return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
  });

  roundRoutes(fastify, ctx);
  runRoutes(fastify, ctx);
  tabletRoutes(fastify, ctx);
  opStateRoutes(fastify, ctx);
  authRoutes(fastify, ctx);
  reviveRoutes(fastify, ctx);
  opRoutes(fastify, ctx);
  playerRoutes(fastify, ctx);
  bankRoutes(fastify, ctx);
  tableRoutes(fastify, ctx);
  serviceWorkerRoutes(fastify, ctx, pages);

  fastify.get('/healthz', async (): Promise<HealthResponse> => ({
    ok: true,
    simVersion: SIM_VERSION,
    contractVersion: CONTRACT_VERSION,
    commit: env.appVersion,
    startedSecAgo: Math.floor((now() - startedAt) / 1000),
    events: state.events,
  }));

  const sendFile = (file: StaticFile | undefined) => async (_req: unknown, reply: import('fastify').FastifyReply) => {
    if (!file) return reply.code(404).type('text/plain; charset=utf-8').send('Not built: run npm run build');
    return reply.type(file.type).header('Cache-Control', file.cache).send(file.body);
  };
  fastify.get('/', sendFile(pages.get('/')));
  fastify.get('/check', sendFile(pages.get('/check')));
  fastify.get('/tablet/', sendFile(pages.get('/tablet/')));
  fastify.get('/operator/', sendFile(pages.get('/operator/')));
  fastify.get('/tablet', async (_req, reply) => reply.redirect('/tablet/'));
  fastify.get('/operator', async (_req, reply) => reply.redirect('/operator/'));
  fastify.get('/assets/*', async (req, reply) => sendFile(pages.get(req.url.split('?')[0]!))(req, reply));
  fastify.get<{ Params: { file: string } }>('/content/:file', async (req, reply) => {
    const m = /^([a-z0-9-]+)\.([0-9a-f]{8})\.json$/.exec(req.params.file);
    const pack = m ? packs.get(m[1]!) : undefined;
    if (!pack || pack.hash !== m![2]) return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
    return reply.type('application/json; charset=utf-8').header('Cache-Control', CACHE_IMMUTABLE).send(pack.bytes);
  });

  return { fastify, state, packs, record, access };
}
