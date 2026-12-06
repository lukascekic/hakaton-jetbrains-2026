// Revive by a recruit (ugovor, section 6): four paths around the rules in
// ../hall/revive. As in POST /api/run, a handler never awaits between "is this
// action key known" and record(), so two requests cannot pass each other.
//
// The request shapes live here until they move to contract/, which task 04 owns.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { Type, type Static } from '@sinclair/typebox';
import { canonicalJson, InputTuple, inputsInOrder, MAX_STEPS, NICK_PATTERN, RoundDescriptor } from '@hakaton/contract';
import { replay, SIM_VERSION } from '@hakaton/sim';
import { fail, type Ctx } from '../ctx';
import {
  decideClaim, decideOpen, decideReady, RECRUIT_STEPS, refuseReady, reviveStatus, type Refusal,
} from '../hall/revive';
import { inputsKnown } from '../inputs';
import { roundSigOk } from '../sign';
import { closeHours } from '../table';

/** A player may open one revive every 10 s (ugovor, section 1). */
export const OPEN_EVERY_MS = 10_000;
/** 900 steps with at most one MOVE and one POWER per step (contract v4), 16 bytes each, plus the round: under 32 KB. */
const READY_BODY_LIMIT = 32 * 1024;

const strict = { additionalProperties: false } as const;
const Uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const Nick = Type.String({ pattern: NICK_PATTERN });

const OpenBody = Type.Object({
  reviveId: Uuid, playerId: Uuid, nick: Nick, runId: Uuid, round: RoundDescriptor,
  atStep: Type.Integer({ minimum: 0, maximum: MAX_STEPS }), height: Type.Integer({ minimum: 0 }),
}, strict);
const ClaimBody = Type.Object({ playerId: Uuid, nick: Nick }, strict);
const ReadyBody = Type.Object({
  playerId: Uuid, round: RoundDescriptor, steps: Type.Literal(RECRUIT_STEPS),
  // One MOVE and one POWER per step at most (contract v4; review 06, finding B1).
  inputs: Type.Array(InputTuple, { maxItems: 2 * RECRUIT_STEPS }),
}, strict);
const Params = Type.Object({ reviveId: Uuid }, strict);
type OpenBody = Static<typeof OpenBody>;
type ClaimBody = Static<typeof ClaimBody>;
type ReadyBody = Static<typeof ReadyBody>;
type Params = Static<typeof Params>;

const MESSAGES: Record<string, string> = {
  not_found: 'Unknown revive.',
  old_event: 'This belongs to an event from before the reset.',
  revive_disabled: 'Revives are switched off.',
  revive_limit: 'This run already has a revive.',
  self_revive: 'You cannot revive yourself.',
  not_new: 'Only a player who has not played in this event can revive.',
  revive_taken: 'Another recruit is already here.',
  revive_expired: 'The call ran out.',
  not_claimed: 'The revive is not waiting for a recruit round.',
  not_your_revive: 'Another player answered this call.',
  version_mismatch: 'The round is from another version of the game.',
  not_alive: 'The recruit did not survive. Try again with a new round.',
};
const refused = (reply: FastifyReply, r: Refusal) => fail(reply, r.status, r.error, MESSAGES[r.error] ?? r.error, r.extra);

export function reviveRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { state, env, hall } = ctx;
  /** playerId -> ts of the last opened revive; memory only, like every rate counter. */
  const lastOpen = new Map<string, number>();

  /** Step 3 of the processing order: a known key returns its stored outcome, or 409 for another body. */
  const stored = (reply: FastifyReply, key: string, body: unknown): FastifyReply | null => {
    const prior = ctx.store.findByKey(key);
    if (!prior) return null;
    if (canonicalJson(prior.body) !== canonicalJson(body)) return fail(reply, 409, 'id_conflict', 'This action was accepted with another body.');
    return reply.code(prior.outcome!.status).send(prior.outcome!.body);
  };

  fastify.post<{ Body: OpenBody }>('/api/revive', { schema: { body: OpenBody } }, async (req, reply) => {
    const body = req.body;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const key = `revive.open:${body.reviveId}`;
    const again = stored(reply, key, body);
    if (again) return again;

    if (!roundSigOk(env.eventSecret, body.round)) return fail(reply, 422, 'bad_signature', 'Round signature does not match.');
    const config = state.configs.get(body.round.configHash);
    if (!config) return fail(reply, 422, 'bad_signature', 'The round names a config this server never issued.');
    const last = lastOpen.get(body.playerId);
    if (last !== undefined && ts - last < OPEN_EVERY_MS) {
      return fail(reply, 429, 'rate_limited', 'One revive every 10 s.', { retryAfterSec: Math.ceil((last + OPEN_EVERY_MS - ts) / 1000) });
    }

    const d = decideOpen(hall, { now: ts, epoch: state.epoch }, body, { reviveEnabled: config.reviveEnabled, publicUrl: env.publicUrl });
    if (!d.ok) return refused(reply, d);
    ctx.record({ ts, type: 'revive_opened', key, epoch: body.round.epoch, body, outcome: { status: 200, body: d.body } });
    lastOpen.set(body.playerId, ts);
    return d.body;
  });

  fastify.get<{ Params: Params }>('/api/revive/:reviveId', { schema: { params: Params } }, async (req, reply) => {
    const ts = ctx.now();
    closeHours(ctx, ts);
    const status = reviveStatus(hall, req.params.reviveId, ts);
    return status ?? fail(reply, 404, 'not_found', MESSAGES.not_found!);
  });

  fastify.post<{ Params: Params; Body: ClaimBody }>('/api/revive/:reviveId/claim', { schema: { params: Params, body: ClaimBody } }, async (req, reply) => {
    const { reviveId } = req.params;
    const body = req.body;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const key = `revive.claim:${reviveId}:${body.playerId}`;
    const again = stored(reply, key, body);
    if (again) return again;

    const d = decideClaim(hall, { now: ts, epoch: state.epoch }, reviveId, body);
    if (!d.ok) return refused(reply, d);
    ctx.record({ ts, type: 'revive_claimed', key, epoch: state.epoch, body, outcome: { status: 200, body: d.body } });
    return d.body;
  });

  fastify.post<{ Params: Params; Body: ReadyBody }>(
    '/api/revive/:reviveId/ready', { bodyLimit: READY_BODY_LIMIT, schema: { params: Params, body: ReadyBody } },
    async (req, reply) => {
      const { reviveId } = req.params;
      const body = req.body;
      if (!inputsInOrder(body.inputs, body.steps)) {
        return fail(reply, 400, 'invalid', 'Inputs must be ordered by step, each step in 0 .. steps - 1.');
      }
      const ts = ctx.now();
      closeHours(ctx, ts);
      const key = `revive.ready:${reviveId}`;
      const again = stored(reply, key, body);
      if (again) return again;

      const r = body.round;
      if (!roundSigOk(env.eventSecret, r)) return fail(reply, 422, 'bad_signature', 'Round signature does not match.');
      const at = { now: ts, epoch: state.epoch };
      const early = refuseReady(hall, at, reviveId, body, SIM_VERSION);
      if (early) return refused(reply, early);

      // Same sim version from here on, so input kinds can be read.
      if (!inputsKnown(body.inputs, false)) return fail(reply, 400, 'invalid', 'A recruit round has MOVE and POWER inputs only.');
      const config = state.configs.get(r.configHash);
      const pack = state.packShapes.get(r.packHash);
      if (!config || !pack) return fail(reply, 422, 'bad_signature', 'The round names a config or pack this server never issued.');
      const end = replay({ seed: r.seed, simVersion: r.simVersion }, pack.shape, config.sim, body.inputs, body.steps, false);

      const d = decideReady(hall, at, reviveId, body, { simVersion: SIM_VERSION, aliveAfterReplay: end.alive });
      if (!d.ok) return refused(reply, d);
      ctx.record({ ts, type: 'revive_ready', key, epoch: state.epoch, body, outcome: { status: 200, body: d.body } });
      return d.body;
    },
  );
}
