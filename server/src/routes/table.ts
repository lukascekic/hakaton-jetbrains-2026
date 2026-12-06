// GET /api/table?player={playerId}&hour={hour} (ugovor, section 4, "Tabela
// sata"; task 06, criterion 4). Always for the current event; without `hour`,
// the current hour. A read, so nothing is stored, but hours whose boundary has
// passed are closed first, like in every other path.
//
// The query shape lives here until it moves to contract/, which task 04 owned.
import type { FastifyInstance } from 'fastify';
import { Type, type Static } from '@sinclair/typebox';
import type { Ctx } from '../ctx';
import { hourBoundary, hourKey, hourOf, type RunRecord } from '../state';
import { closeHours, closesInSec, hourTable, recordOf } from '../table';

const TableQuery = Type.Object({
  player: Type.Optional(Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' })),
  hour: Type.Optional(Type.String({ pattern: '^[0-9]{1,9}$' })),
}, { additionalProperties: false });
type TableQuery = Static<typeof TableQuery>;

export function tableRoutes(fastify: FastifyInstance, ctx: Ctx): void {
  const { state } = ctx;
  fastify.get<{ Querystring: TableQuery }>('/api/table', { schema: { querystring: TableQuery } }, async (req) => {
    const ts = ctx.now();
    closeHours(ctx, ts);
    const hour = req.query.hour === undefined ? hourOf(ts) : Number(req.query.hour);
    const epoch = state.epoch;
    const rows = hourTable(state, epoch, hour);
    const final = ts >= hourBoundary(hour);
    const w = final ? state.finals.get(hourKey(epoch, hour)) ?? null : null;

    let me: { rank: number | null; height: number; verify: RunRecord['verify']; onTable: boolean } | null = null;
    const playerId = req.query.player;
    if (playerId) {
      const row = rows.find((r) => r.playerId === playerId);
      if (row) {
        me = { rank: row.rank, height: row.height, verify: row.verify, onTable: true };
      } else {
        // Not on the table: the highest accepted run of that hour, with the same height the earlier one.
        let best: RunRecord | null = null;
        for (const r of state.runsByHour.get(hourKey(epoch, hour)) ?? []) {
          if (r.playerId !== playerId) continue;
          if (!best || r.height > best.height || (r.height === best.height && r.id < best.id)) best = r;
        }
        if (best) me = { rank: null, height: best.height, verify: best.verify, onTable: false };
      }
    }

    return {
      hour,
      closesInSec: closesInSec(hour, ts),
      final,
      verifyMode: 'replay' as const,
      top: rows.slice(0, 10).map(({ rank, nick, height, verify }) => ({ rank, nick, height, verify })),
      me,
      record: recordOf(rows),
      winner: w ? { nick: w.nick, height: w.height } : null,
    };
  });
}
