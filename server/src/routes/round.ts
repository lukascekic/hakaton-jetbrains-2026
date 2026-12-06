// GET /api/round (ugovor, section 3).
import type { FastifyInstance } from 'fastify';
import { canonicalJson, RoundQuery, type RoundConfig, type RoundResponse } from '@hakaton/contract';
import { configFor, shapeOf, SIM_VERSION } from '@hakaton/sim';
import { fail, type Ctx } from '../ctx';
import { shortHash } from '../files';
import { seedFor, signRound } from '../sign';
import { hourOf } from '../state';
import { closeHours, closesInSec } from '../table';

export function roundRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  fastify.get<{ Querystring: { player: string } }>('/api/round', { schema: { querystring: RoundQuery } }, async (req, reply) => {
    const { state, env } = ctx;
    const s = state.settings;
    const pack = ctx.packs.get(s.packId);
    if (!pack) return fail(reply, 503, 'unavailable', `Pack ${s.packId} is not loaded.`);

    const config: RoundConfig = {
      difficulty: s.difficulty,
      reviveEnabled: s.reviveEnabled,
      bankRequired: s.bankRequired,
      bankSymbols: 10,
      sim: { ...configFor(s.difficulty) },
    };
    const configHash = shortHash(canonicalJson(config));
    const ts = ctx.now();
    closeHours(ctx, ts);
    // The round is issued only once both events for its hashes are written.
    if (!state.configs.has(configHash)) {
      ctx.record({ ts, type: 'config_issued', key: null, epoch: state.epoch, body: { configHash, config }, outcome: null });
    }
    if (!state.packShapes.has(pack.hash)) {
      ctx.record({ ts, type: 'pack_seen', key: null, epoch: state.epoch, body: { packId: pack.packId, packHash: pack.hash, shape: shapeOf(pack.json) }, outcome: null });
    }

    const hour = hourOf(ts);
    const epoch = state.epoch;
    const variant = 0;
    const unsigned = {
      epoch, hour, variant, seed: seedFor(env.eventSecret, epoch, hour, variant),
      simVersion: SIM_VERSION, packId: pack.packId, packHash: pack.hash, configHash,
    };
    const body: RoundResponse = {
      round: { ...unsigned, sig: signRound(env.eventSecret, unsigned) },
      config,
      packUrl: pack.url,
      hourClosesInSec: closesInSec(hour, ts),
      nick: state.nicks.get(req.query.player) ?? null,
    };
    return body;
  });
}
