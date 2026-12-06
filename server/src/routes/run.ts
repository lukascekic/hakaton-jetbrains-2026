// POST /api/run (ugovor, sections 1 and 4).
//
// From "is this action key known" to record() the handler never awaits, and
// node:sqlite is synchronous: two equal requests at the same moment are
// handled one after the other, like two requests one after the other.
import type { FastifyInstance } from 'fastify';
import { canonicalJson, INPUT_CONTINUE, INPUT_MOVE, inputsInOrder, MOVE_MAX, RUN_BODY_LIMIT, RunRequest, type RunResponse } from '@hakaton/contract';
import { replay, SIM_VERSION } from '@hakaton/sim';
import { fail, type Ctx } from '../ctx';
import { revivePermitValid } from '../hall/revive';
import { roundSigOk } from '../sign';
import { hourBoundary } from '../state';
import { closeHours } from '../table';

/** One run per player every 5 s (ugovor, section 1). */
export const RUN_EVERY_MS = 5000;

export function runRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  fastify.post<{ Body: RunRequest }>('/api/run', { bodyLimit: RUN_BODY_LIMIT, schema: { body: RunRequest } }, async (req, reply) => {
    const { state, env } = ctx;
    const body = req.body;

    // 1. Shape. Size, structure and types are checked by Fastify before this.
    if (!inputsInOrder(body.inputs, body.steps)) {
      return fail(reply, 400, 'invalid', 'Inputs must be ordered by step, each step in 0 .. steps - 1.');
    }
    // A permit comes with exactly one CONTINUE, and a CONTINUE only with a permit (ugovor, section 4).
    const continues = body.inputs.filter((input) => input[1] === INPUT_CONTINUE);
    if (continues.length > 1) return fail(reply, 400, 'invalid', 'At most one CONTINUE in a run.');
    if ((continues.length === 1) !== (body.permit !== undefined)) {
      return fail(reply, 400, 'invalid', 'A run has a permit exactly when it has a CONTINUE.');
    }

    // Hours whose boundary has passed are closed before the command (ugovor, section 12).
    const ts = ctx.now();
    closeHours(ctx, ts);

    // 2. A known action key returns the stored outcome, with no further check.
    const key = `run:${body.runId}`;
    const prior = ctx.store.findByKey(key);
    if (prior) {
      if (canonicalJson(prior.body) !== canonicalJson(body)) {
        return fail(reply, 409, 'id_conflict', 'This runId was accepted with another body.');
      }
      return reply.code(prior.outcome!.status).send(prior.outcome!.body);
    }

    // 3. Checks by the current state: signature, then rate.
    const r = body.round;
    if (!roundSigOk(env.eventSecret, r)) return fail(reply, 422, 'bad_signature', 'Round signature does not match.');
    const last = state.lastRunTs.get(body.playerId);
    if (last !== undefined && ts - last < RUN_EVERY_MS) {
      return fail(reply, 429, 'rate_limited', 'One run every 5 s.', { retryAfterSec: Math.ceil((last + RUN_EVERY_MS - ts) / 1000) });
    }

    // The permit (I9, task 06): a revive that is ready, opened for this run and for this fall step.
    // It is spent in the run_accepted event below, so a second run finds it used.
    const permitOk = body.permit !== undefined && body.permit.kind === 'revive'
      && revivePermitValid(ctx.hall, { runId: body.runId, permitId: body.permit.id, continueStep: continues[0]![0] });

    // 4. Computing. Input kinds are read only for a run of this sim version.
    const sameVersion = r.simVersion === SIM_VERSION;
    const config = state.configs.get(r.configHash);
    let height: number;
    let verify: RunResponse['verify'];
    let mismatch = false;
    if (sameVersion) {
      // MOVE carries 0 .. 1023; CONTINUE carries 0 (ugovor, section 4).
      if (body.inputs.some((input) => (input[1] === INPUT_MOVE ? input[2] < 0 || input[2] > MOVE_MAX
        : input[1] === INPUT_CONTINUE ? input[2] !== 0 : true))) {
        return fail(reply, 400, 'invalid', 'This sim version knows only MOVE (0 .. 1023) and CONTINUE (0) inputs.');
      }
      const pack = state.packShapes.get(r.packHash);
      if (!config || !pack) {
        // A valid signature over hashes this table never recorded: the table is not the one that issued the round.
        return fail(reply, 422, 'bad_signature', 'The round names a config or pack this server never issued.');
      }
      // Without a valid permit the replay ends where the player fell.
      const end = replay({ seed: r.seed, simVersion: r.simVersion }, pack.shape, config.sim, body.inputs, body.steps, permitOk);
      height = end.height;
      verify = 'replay';
      mismatch = (continues.length === 1 && !permitOk) || end.height !== body.claim.height || end.hash !== body.claim.hash;
    } else {
      height = body.claim.height;
      verify = 'none';
    }

    // 5. Why it is not on the table, by priority.
    const why: RunResponse['why'] =
      r.epoch !== state.epoch ? 'old_event'
        : ts >= hourBoundary(r.hour) ? 'late'
          : !sameVersion ? 'old_version'
            : config?.bankRequired ? 'needs_bank'
              : null;
    const out: RunResponse = {
      runId: body.runId, status: 'accepted', height, verify, mismatch, permitUsed: permitOk,
      epoch: r.epoch, hour: r.hour, onTable: why === null, why,
    };

    // 6. One event, then the reply.
    ctx.record({ ts, type: 'run_accepted', key, epoch: r.epoch, body, outcome: { status: 200, body: out } });
    return out;
  });
}
