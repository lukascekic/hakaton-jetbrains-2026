// POST /api/bank, the booth entry (ugovor, section 6), around the rules in
// ../hall/bank. The entry gives a place on the hour table and nothing else
// (contract v3: no extra life). As everywhere, nothing is awaited between
// "is this key known" and record().
//
// The request shape lives here until it moves to contract/, which task 04 owns.
import type { FastifyInstance } from 'fastify';
import { Type, type Static } from '@sinclair/typebox';
import { canonicalJson } from '@hakaton/contract';
import { fail, type Ctx } from '../ctx';
import { BankAttempts, decideBank, type RunFacts } from '../hall/bank';
import type { RunRecord } from '../state';
import { closeHours } from '../table';

const strict = { additionalProperties: false } as const;
const Uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const BankBody = Type.Object({
  bankId: Uuid, playerId: Uuid, runId: Uuid,
  code: Type.Array(Type.Integer({ minimum: 0, maximum: 9 }), { minItems: 3, maxItems: 3 }),
}, strict);
type BankBody = Static<typeof BankBody>;

/** Booth codes are three digits (contract v3, `bankSymbols: 10`). */
export const BANK_SYMBOLS = 10;

const MESSAGES: Record<string, string> = {
  not_found: 'Unknown run.',
  wrong_code: 'Wrong code. Read the three digits on the iPad.',
  not_your_run: 'This run belongs to another player.',
  hour_closed: 'The hour of this run is closed.',
  old_event: 'This run is from before the reset.',
};

export function bankRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { state, env } = ctx;
  const attempts = new BankAttempts();

  const runById = (runId: string): RunRecord | undefined => {
    for (const list of state.runsByHour.values()) {
      const r = list.find((x) => x.runId === runId);
      if (r) return r;
    }
    return undefined;
  };

  fastify.post<{ Body: BankBody }>('/api/bank', { schema: { body: BankBody } }, async (req, reply) => {
    const body = req.body;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const key = `bank:${body.bankId}`;
    const prior = ctx.store.findByKey(key);
    if (prior) {
      if (canonicalJson(prior.body) !== canonicalJson(body)) return fail(reply, 409, 'id_conflict', 'This bankId was accepted with another body.');
      return reply.code(prior.outcome!.status).send(prior.outcome!.body);
    }

    // Five attempts a minute for one player; counted before the code is checked.
    const take = attempts.take(body.playerId, ts);
    if (!take.allowed) return fail(reply, 429, 'rate_limited', 'Five attempts a minute.', { retryAfterSec: take.retryAfterSec });

    const run = runById(body.runId);
    const facts: RunFacts | null = run ? { playerId: run.playerId, epoch: run.epoch, hour: run.hour } : null;
    // On the table once banked: the run is waiting only for the booth, or needs nothing.
    const onTable = run !== undefined && (run.why === null || run.why === 'needs_bank') && !state.hidden.has(run.playerId);
    const d = decideBank(ctx.hall, { now: ts, epoch: state.epoch }, body, {
      run: facts, secret: env.eventSecret, symbols: BANK_SYMBOLS, attemptsLeft: take.left, onTableOnceBanked: onTable,
    });
    if (!d.ok) return fail(reply, d.status, d.error, MESSAGES[d.error] ?? d.error, d.extra);
    // A run already banked with another bankId gets 200 too; the first entry stands (applyEvent keeps it).
    ctx.record({ ts, type: 'banked', key, epoch: run!.epoch, body, outcome: { status: 200, body: d.body } });
    return d.body;
  });
}
