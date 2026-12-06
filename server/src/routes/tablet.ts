// GET /api/tablet (ugovor, section 7).
import type { FastifyInstance } from 'fastify';
import { HEADER_DISPLAY_KEY, type TabletResponse } from '@hakaton/contract';
import { fail, type Ctx } from '../ctx';
import { safeEqual } from '../sign';
import { hourKey, hourOf } from '../state';
import { closeHours, closesInSec, hourLabel, hourTable, recordOf } from '../table';

export function tabletRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  fastify.get('/api/tablet', async (req, reply) => {
    const { state, env } = ctx;
    const key = req.headers[HEADER_DISPLAY_KEY.toLowerCase()];
    if (typeof key !== 'string' || !safeEqual(key, env.displayKey)) {
      return fail(reply, 401, 'unauthorized', 'Display key is missing or wrong.');
    }
    const ts = ctx.now();
    closeHours(ctx, ts);
    const hour = hourOf(ts);
    const rows = hourTable(state, state.epoch, hour);
    const players = new Set<string>();
    for (const r of state.runsByHour.get(hourKey(state.epoch, hour)) ?? []) {
      if (!state.hidden.has(r.playerId)) players.add(r.playerId);
    }
    const body: TabletResponse = {
      // Every change of the picture is a new event or a new hour, and both only grow.
      v: state.events + hour,
      verifyMode: 'replay',
      event: { name: state.settings.eventName, prizes: state.settings.prizes },
      joinUrl: `${env.publicUrl}/`,
      hour: { hour, label: hourLabel(hour), closesInSec: closesInSec(hour, ts) },
      bank: { required: state.settings.bankRequired, symbols: 10, code: null, changesInSec: 0 },
      tower: [],
      table: rows.slice(0, 10).map(({ rank, nick, height, verify }) => ({ rank, nick, height, verify })),
      recruiters: [],
      record: recordOf(rows),
      stats: { playingNow: 0, playersThisHour: players.size },
    };
    return body;
  });
}
