// GET /api/tablet (ugovor, section 7).
import type { FastifyInstance } from 'fastify';
import { HEADER_DISPLAY_KEY, type TabletResponse } from '@hakaton/contract';
import { fail, type Ctx } from '../ctx';
import { hourKey, hourOf } from '../state';
import { codeForDisplay } from '../hall/bank';
import { recruiters } from '../hall/revive';
import { closeHours, closesInSec, hourLabel, hourTable, recordOf } from '../table';

export function tabletRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  fastify.get('/api/tablet', async (req, reply) => {
    const { state, env } = ctx;
    const key = req.headers[HEADER_DISPLAY_KEY.toLowerCase()];
    // Only a key of an active iPad link from the panel (task 10).
    if (typeof key !== 'string' || !ctx.access.displayKeyOk(key)) {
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
    const tower = ctx.tower.current(ts, state.hidden);
    const body: TabletResponse = {
      // Every change of the picture is a new event, a new hour, a change of the tower or a new minute; all only grow.
      // The booth code changes every minute, so the minute is part of it too.
      v: state.events + hour + ctx.tower.changes + Math.floor(ts / 60_000),
      verifyMode: 'replay',
      event: { name: state.settings.eventName, prizes: state.settings.prizes },
      joinUrl: `${env.publicUrl}/`,
      hour: { hour, label: hourLabel(hour), closesInSec: closesInSec(hour, ts) },
      // The code changes every minute and is only shown while the booth entry is required.
      bank: state.settings.bankRequired
        ? { required: true, symbols: 10, ...codeForDisplay(env.eventSecret, ts, 10) }
        : { required: false, symbols: 10, code: null, changesInSec: 0 },
      tower,
      table: rows.slice(0, 10).map(({ rank, nick, height, verify }) => ({ rank, nick, height, verify })),
      recruiters: recruiters(ctx.hall, state.epoch, state.hidden).map(({ rank, playerId, count }) => ({ rank, nick: state.nicks.get(playerId) ?? '', count })),
      record: recordOf(rows),
      stats: { playingNow: ctx.tower.playingNow(ts), playersThisHour: players.size },
    };
    return body;
  });
}
