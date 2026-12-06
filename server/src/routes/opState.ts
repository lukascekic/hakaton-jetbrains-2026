// GET /api/op/state (ugovor, section 8).
import type { FastifyInstance } from 'fastify';
import { CONTRACT_VERSION, type OpStateResponse } from '@hakaton/contract';
import { SIM_VERSION } from '@hakaton/sim';
import { fail, type Ctx } from '../ctx';
import { safeEqual } from '../sign';
import { hourBoundary, hourKey, hourOf, type RunRecord } from '../state';
import { closeHours, hourLabel, hourTable, recordOf } from '../table';

/** The operator key from "Authorization: Bearer {key}", checked in constant time. */
export function operatorOk(ctx: Ctx, header: string | undefined): boolean {
  const m = typeof header === 'string' ? /^Bearer (.+)$/.exec(header) : null;
  return m !== null && safeEqual(m[1]!, ctx.env.operatorKey);
}

export function opStateRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  fastify.get('/api/op/state', async (req, reply) => {
    if (!operatorOk(ctx, req.headers.authorization)) return fail(reply, 401, 'unauthorized', 'Operator key is missing or wrong.');
    const { state, env } = ctx;
    const ts = ctx.now();
    closeHours(ctx, ts);
    const hour = hourOf(ts);
    const epoch = state.epoch;

    const runs: RunRecord[] = [];
    for (const list of state.runsByHour.values()) {
      if (list[0]!.epoch === epoch) runs.push(...list);
    }
    const stats: OpStateResponse['stats'] = {
      playersTotal: new Set(runs.map((r) => r.playerId)).size,
      runsTotal: runs.length,
      runsThisHour: runs.filter((r) => r.hour === hour).length,
      // Revives of this event that reached ready (task 06).
      recruitsTotal: [...ctx.hall.revives.values()].filter((r) => r.epoch === epoch && r.readySeq !== null).length,
      // Booth entries of runs of this event and this hour (task 06).
      banksThisHour: runs.filter((r) => r.hour === hour && state.banked.has(r.runId)).length,
      mismatches: runs.filter((r) => r.mismatch).length,
      notReplayed: runs.filter((r) => r.verify !== 'replay').length,
      lateRuns: runs.filter((r) => r.late).length,
      playingNow: ctx.tower.playingNow(ts),
      rejectedSinceStart: ctx.runtime.rejected,
    };

    // The current hour, and up to eleven earlier hours of this event that have runs; oldest first.
    const hours: OpStateResponse['hours'] = [];
    for (let h = hour - 11; h <= hour; h += 1) {
      if (h !== hour && !state.runsByHour.has(hourKey(epoch, h))) continue;
      const w = state.finals.get(hourKey(epoch, h)) ?? null;
      hours.push({
        hour: h,
        label: hourLabel(h),
        final: ts >= hourBoundary(h),
        winner: w ? { playerId: w.playerId, nick: w.nick, height: w.height } : null,
        top: recordOf(hourTable(state, epoch, h)),
      });
    }

    const body: OpStateResponse = {
      settings: { ...state.settings },
      packs: [...ctx.packs.values()].map((p) => ({ packId: p.packId, title: p.title })),
      tabletUrl: `${env.publicUrl}/tablet/#k=${env.displayKey}`,
      stats,
      hours,
      server: {
        epoch, simVersion: SIM_VERSION, contractVersion: CONTRACT_VERSION, verifyMode: 'replay',
        startedSecAgo: Math.floor((ts - ctx.runtime.startedAt) / 1000), restarts: state.restarts, events: state.events,
      },
    };
    return body;
  });
}
