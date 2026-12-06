// POST /api/player (ugovor, section 2) and POST /api/pos (section 5).
//
// The request shapes live here until they move to contract/, which task 04 owns.
import type { FastifyInstance } from 'fastify';
import { Type, type Static } from '@sinclair/typebox';
import { canonicalJson, NICK_PATTERN } from '@hakaton/contract';
import { fail, type Ctx } from '../ctx';
import { closeHours } from '../table';

const strict = { additionalProperties: false } as const;
const Uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const Nick = Type.String({ pattern: NICK_PATTERN });

const PlayerBody = Type.Object({ changeId: Uuid, playerId: Uuid, nick: Nick }, strict);
const PosBody = Type.Object({
  playerId: Uuid, nick: Nick, hour: Type.Integer({ minimum: 0 }), height: Type.Integer({ minimum: 0, maximum: 10_000_000 }),
}, strict);
type PlayerBody = Static<typeof PlayerBody>;
type PosBody = Static<typeof PosBody>;

export function playerRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { state } = ctx;

  /**
   * A nick change. Two different changes count in the order they first reach
   * the server; a repeated changeId gets the same answer and changes nothing.
   */
  fastify.post<{ Body: PlayerBody }>('/api/player', { schema: { body: PlayerBody } }, async (req, reply) => {
    const body = req.body;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const key = `player:${body.changeId}`;
    const prior = ctx.store.findByKey(key);
    if (prior) {
      if (canonicalJson(prior.body) !== canonicalJson(body)) return fail(reply, 409, 'id_conflict', 'This changeId was accepted with another body.');
      return reply.code(prior.outcome!.status).send(prior.outcome!.body);
    }
    const out = { changeId: body.changeId, status: 'saved' as const };
    ctx.record({ ts, type: 'player_named', key, epoch: state.epoch, body, outcome: { status: 200, body: out } });
    return out;
  });

  /** The tower. Never stored, never repeated: 204 or 429, nothing else to say. */
  fastify.post<{ Body: PosBody }>('/api/pos', { schema: { body: PosBody } }, async (req, reply) => {
    const body = req.body;
    const ts = ctx.now();
    const r = ctx.tower.report(body.playerId, { nick: state.nicks.get(body.playerId) ?? body.nick, hour: body.hour, height: body.height }, ts);
    if (!r.ok) return fail(reply, 429, 'rate_limited', 'One position a second.', { retryAfterSec: r.retryAfterSec });
    // The server meets a player at the first run or the first position, and takes the nick from
    // it (ugovor, section 2; review 06, A7). The position itself is never stored; only this
    // one introduction is, once per player, so the name and hiding survive a restart.
    if (!state.nicks.has(body.playerId)) {
      closeHours(ctx, ts);
      ctx.record({ ts, type: 'player_named', key: null, epoch: state.epoch, body: { playerId: body.playerId, nick: body.nick }, outcome: null });
    }
    return reply.code(204).send();
  });
}
