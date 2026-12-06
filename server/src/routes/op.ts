// Operator panel (ugovor, sections 8 and 12): settings, event reset, hiding a
// player, the player list and the event export. Every path needs the operator
// key, checked before a stored outcome is returned (processing order, step 2
// before step 3). GET /api/op/state is in opState.ts (task 04).
//
// The request shapes live here until they move to contract/, which task 04 owns.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Type, type Static } from '@sinclair/typebox';
import { canonicalJson, type RoundConfig } from '@hakaton/contract';
import { configFor } from '@hakaton/sim';
import { fail, type Ctx } from '../ctx';
import { shortHash } from '../files';
import { BANK_READY, REVIVE_READY } from '../hall/features';
import { closeHours } from '../table';
import type { Settings } from '../state';
import { gate } from './auth';

const strict = { additionalProperties: false } as const;
const Uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });

const SettingsShape = Type.Object({
  eventName: Type.String({ minLength: 1, maxLength: 60 }),
  prizes: Type.String({ maxLength: 120 }),
  difficulty: Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(3)]),
  packId: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }),
  reviveEnabled: Type.Boolean(),
  bankRequired: Type.Boolean(),
}, strict);
const SettingsBody = Type.Object({ changeId: Uuid, settings: SettingsShape }, strict);
const ResetBody = Type.Object({ changeId: Uuid }, strict);
const HideBody = Type.Object({ changeId: Uuid, playerId: Uuid, hidden: Type.Boolean() }, strict);
type SettingsBody = Static<typeof SettingsBody>;
type ResetBody = Static<typeof ResetBody>;
type HideBody = Static<typeof HideBody>;

/** The config a round gets for these settings; the same shape GET /api/round issues. */
export function configOf(s: Settings): RoundConfig {
  return { difficulty: s.difficulty, reviveEnabled: s.reviveEnabled, bankRequired: s.bankRequired, bankSymbols: 10, sim: { ...configFor(s.difficulty) } };
}

export function opRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { state } = ctx;

  // Admins only (task 10); the export also lets the check tools in with OPERATOR_KEY, read-only.
  const denied = (req: FastifyRequest, reply: FastifyReply, machine = false): FastifyReply | null =>
    gate(ctx, req, reply, machine) ? null : reply;

  /** A known key returns its stored outcome, or 409 for another body. */
  const stored = (reply: FastifyReply, key: string, body: unknown): FastifyReply | null => {
    const prior = ctx.store.findByKey(key);
    if (!prior) return null;
    if (canonicalJson(prior.body) !== canonicalJson(body)) return fail(reply, 409, 'id_conflict', 'This changeId was accepted with another body.');
    return reply.code(prior.outcome!.status).send(prior.outcome!.body);
  };

  fastify.put<{ Body: SettingsBody }>('/api/op/settings', { schema: { body: SettingsBody } }, async (req, reply) => {
    const no = denied(req, reply);
    if (no) return no;
    const ts = ctx.now();
    closeHours(ctx, ts);
    // Plan decision 12: a feature this version cannot finish stays off. The event keeps the settings as
    // accepted, also in its body, so an older version reading the same table after a rollback gets the
    // same values (rollback probe, 06:07: task 04 reads the body and would have turned the feature on).
    // A retry is compared after the same step, so the same request still gets the stored outcome.
    const settings: Settings = {
      ...req.body.settings,
      reviveEnabled: req.body.settings.reviveEnabled && REVIVE_READY,
      bankRequired: req.body.settings.bankRequired && BANK_READY,
    };
    // The event body keeps the accepted settings (read by every version) and the request as sent
    // (`requested`), so a retry is matched against what was really sent, also after a deploy that
    // changed what features.ts allows (review 06, finding A5).
    const body = { changeId: req.body.changeId, settings, requested: req.body.settings };
    const key = `op.settings:${body.changeId}`;
    const prior = ctx.store.findByKey(key);
    if (prior) {
      const p = prior.body as { changeId: string; settings: Settings; requested?: Settings };
      // An older record has no `requested`: then it is compared after the same switch step.
      const same = p.requested !== undefined
        ? canonicalJson({ changeId: p.changeId, settings: p.requested }) === canonicalJson(req.body)
        : canonicalJson({ changeId: p.changeId, settings: p.settings }) === canonicalJson({ changeId: body.changeId, settings });
      if (!same) return fail(reply, 409, 'id_conflict', 'This changeId was accepted with another body.');
      return reply.code(prior.outcome!.status).send(prior.outcome!.body);
    }

    if (!ctx.packs.has(settings.packId)) return fail(reply, 422, 'unknown_pack', `No pack ${settings.packId} on this server.`);
    const out = { changeId: body.changeId, settings, configHash: shortHash(canonicalJson(configOf(settings))) };
    ctx.record({ ts, type: 'settings_changed', key, epoch: state.epoch, body, outcome: { status: 200, body: out } });
    return out;
  });

  fastify.post<{ Body: ResetBody }>('/api/op/reset', { schema: { body: ResetBody } }, async (req, reply) => {
    const no = denied(req, reply);
    if (no) return no;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const body = req.body;
    const key = `op.reset:${body.changeId}`;
    const again = stored(reply, key, body);
    if (again) return again;

    // The event row belongs to the event it ends; applying it moves the state to the next one.
    const out = { changeId: body.changeId, status: 'reset' as const, epoch: state.epoch + 1 };
    ctx.record({ ts, type: 'event_reset', key, epoch: state.epoch, body, outcome: { status: 200, body: out } });
    return out;
  });

  fastify.post<{ Body: HideBody }>('/api/op/hide', { schema: { body: HideBody } }, async (req, reply) => {
    const no = denied(req, reply);
    if (no) return no;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const body = req.body;
    const key = `op.hide:${body.changeId}`;
    const again = stored(reply, key, body);
    if (again) return again;

    // A player seen only on the tower can be hidden too (review 06, finding A7).
    if (!state.nicks.has(body.playerId) && !ctx.tower.has(body.playerId)) return fail(reply, 404, 'not_found', 'No such player.');
    const out = { changeId: body.changeId, playerId: body.playerId, hidden: body.hidden };
    ctx.record({ ts, type: 'player_hidden', key, epoch: state.epoch, body, outcome: { status: 200, body: out } });
    return out;
  });

  fastify.get('/api/op/players', async (req, reply) => {
    const no = denied(req, reply);
    if (no) return no;
    const ts = ctx.now();
    closeHours(ctx, ts);
    type Best = { height: number; verify: 'replay' | 'bounds' | 'none'; id: number };
    const byPlayer = new Map<string, { runs: number; best: Best; bestReplay: number | null }>();
    for (const list of state.runsByHour.values()) {
      for (const r of list) {
        if (r.epoch !== state.epoch) continue;
        const p = byPlayer.get(r.playerId) ?? { runs: 0, best: { height: -1, verify: r.verify, id: Infinity }, bestReplay: null };
        p.runs += 1;
        // Highest accepted run; with the same height, the one with the smaller event id.
        if (r.height > p.best.height || (r.height === p.best.height && r.id < p.best.id)) p.best = { height: r.height, verify: r.verify, id: r.id };
        if (r.verify === 'replay' && (p.bestReplay === null || r.height > p.bestReplay)) p.bestReplay = r.height;
        byPlayer.set(r.playerId, p);
      }
    }
    const players = [...byPlayer.entries()]
      .sort((a, b) => b[1].best.height - a[1].best.height || a[1].best.id - b[1].best.id)
      .map(([playerId, p]) => ({
        playerId,
        nick: state.nicks.get(playerId) ?? '',
        hidden: state.hidden.has(playerId),
        runs: p.runs,
        best: { height: p.best.height, verify: p.best.verify },
        bestReplay: p.bestReplay,
      }));
    return { players };
  });

  fastify.get('/api/op/export', async (req, reply) => {
    const who = gate(ctx, req, reply, true);
    if (!who) return reply;
    const ts = ctx.now();
    // A machine read never writes hour_final (review 10, A1).
    if (who.kind === 'admin') closeHours(ctx, ts);
    // One JSON object a line, in id order, every line ending with a newline; empty export is an empty body.
    const lines = ctx.store.readAll().map((e) =>
      `${JSON.stringify({ id: e.id, ts: e.ts, type: e.type, key: e.key, epoch: e.epoch, body: e.body, outcome: e.outcome })}\n`);
    return reply.type('application/x-ndjson').send(lines.join(''));
  });
}
