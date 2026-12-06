// Verify the event export independently of the server's projections.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const hourMs = 3_600_000;
const boundary = (hour) => (hour + 1) * hourMs + 120_000;
const hourKey = (epoch, hour) => `${epoch}:${hour}`;
const own = (value, key) => value != null && Object.hasOwn(value, key);
const jsonObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const accepted = (status) => Number.isInteger(status) && status >= 200 && status < 300;

function parseLines(text, label) {
  return text.split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line)];
    } catch {
      throw new Error(`${label}, line ${index + 1}: invalid JSON`);
    }
  });
}

// Replay only what is needed for ranking. Names and visibility follow event
// order. A second bank acknowledgement never changes the first bank entry.
function rank(events, epoch, hour, { winner = false } = {}) {
  const names = new Map();
  const hidden = new Set();
  const banks = new Set();
  const runs = [];
  for (const event of events) {
    if (winner && event.ts >= boundary(hour)) continue;
    const { body, outcome } = event;
    switch (event.type) {
      case 'player_named':
        names.set(body.playerId, body.nick);
        break;
      case 'player_hidden':
        if (body.hidden) hidden.add(body.playerId);
        else hidden.delete(body.playerId);
        break;
      case 'banked':
        if (event.epoch === epoch) banks.add(body.runId);
        break;
      case 'run_accepted':
        if (!names.has(body.playerId)) names.set(body.playerId, body.nick);
        if (event.epoch === epoch && body.round.hour === hour) {
          const { height, verify, why } = outcome.body;
          runs.push({ id: event.id, ts: event.ts, height, verify, why, playerId: body.playerId, runId: body.runId });
        }
        break;
    }
  }
  const best = new Map();
  const compare = (a, b) => b.height - a.height || a.id - b.id;
  for (const run of runs) {
    if (run.ts >= boundary(hour) || hidden.has(run.playerId)) continue;
    if (run.why !== null && (run.why !== 'needs_bank' || !banks.has(run.runId))) continue;
    if (winner && run.verify !== 'replay') continue;
    const prior = best.get(run.playerId);
    if (!prior || compare(run, prior) < 0) best.set(run.playerId, run);
  }
  return [...best.values()].sort(compare).map((run) => ({ ...run, nick: names.get(run.playerId) }));
}

function verify(events, acks, table, liveEpoch) {
  const errors = [];
  const report = (event, check, message) => errors.push(`id ${event?.id ?? '-'} [${check}] ${message}`);
  const keyed = new Map();
  const spent = new Map();
  const claimed = new Map();
  const ready = new Map();
  const banks = new Map();
  const finals = new Map();
  const runs = new Map();
  const hourActions = [];
  let epoch = 1;
  let priorId = 0;

  for (const event of events) {
    if (!jsonObject(event) || !Number.isSafeInteger(event.id) || event.id < 1 ||
        !Number.isSafeInteger(event.ts) || !Number.isSafeInteger(event.epoch) ||
        typeof event.type !== 'string' || (event.key !== null && typeof event.key !== 'string') ||
        !jsonObject(event.body) ||
        (event.key === null ? event.outcome !== null : !accepted(event.outcome?.status) || !own(event.outcome, 'body'))) {
      report(event, 'export', 'invalid event envelope');
      continue;
    }
    if (event.id !== priorId + 1) report(event, 'sequence', `expected id ${priorId + 1}`);
    priorId = event.id;
    if (event.key !== null) {
      const entries = keyed.get(event.key) ?? [];
      if (entries.length) report(event, 'sequence', `duplicate key ${event.key} (first id ${entries[0].id})`);
      entries.push(event);
      keyed.set(event.key, entries);
    }

    const { body, outcome } = event;
    switch (event.type) {
      case 'event_reset':
        if (!Number.isSafeInteger(outcome?.body?.epoch)) report(event, 'export', 'reset is missing its new epoch');
        else epoch = outcome.body.epoch;
        break;
      case 'run_accepted': {
        const hour = body.round?.hour;
        if (!Number.isSafeInteger(hour) || typeof body.runId !== 'string' ||
            typeof body.playerId !== 'string' || !Number.isFinite(outcome?.body?.height) ||
            !own(outcome.body, 'why')) {
          report(event, 'export', 'run is missing its hour, identity or outcome');
          break;
        }
        runs.set(body.runId, event);
        hourActions.push({ event, hour });
        if (outcome.body.permitUsed === true) {
          const permit = body.permit;
          if (permit?.kind !== 'revive' || typeof permit.id !== 'string') {
            report(event, 'permit', 'permitUsed without a revive permit');
          } else if (spent.has(permit.id)) {
            report(event, 'permit', `revive ${permit.id} already spent at id ${spent.get(permit.id)}`);
          } else {
            spent.set(permit.id, event.id);
          }
        }
        break;
      }
      case 'revive_claimed':
      case 'revive_ready': {
        // The reviveId is a path parameter. The export puts it in the outcome.
        const reviveId = outcome?.body?.reviveId;
        const isClaim = event.type === 'revive_claimed';
        const seen = isClaim ? claimed : ready;
        if (typeof reviveId !== 'string') {
          report(event, 'revive', 'missing reviveId in the outcome');
          break;
        }
        if (seen.has(reviveId)) report(event, 'revive', `duplicate ${event.type} for ${reviveId}`);
        else seen.set(reviveId, event);
        if (!isClaim && (claimed.get(reviveId)?.epoch !== event.epoch || claimed.get(reviveId).id >= event.id)) {
          report(event, 'revive', `ready for ${reviveId} has no earlier claim in this epoch`);
        }
        break;
      }
      case 'banked': {
        const first = banks.get(body.runId);
        const result = outcome?.body;
        if (typeof body.runId !== 'string' || !result || result.runId !== body.runId ||
            result.bankId !== body.bankId || result.status !== 'banked' || typeof result.onTable !== 'boolean') {
          report(event, 'bank', 'bank outcome does not describe the accepted request');
          break;
        }
        const { bankId, ...effect } = result;
        if (!first) banks.set(body.runId, { event, effect, status: outcome.status });
        else if (event.epoch !== first.event.epoch || body.playerId !== first.event.body.playerId ||
                 outcome.status !== first.status || !isDeepStrictEqual(effect, first.effect)) {
          report(event, 'bank', `bank for ${body.runId} changes the outcome of id ${first.event.id}`);
        }
        const run = runs.get(body.runId);
        if (!run || run.epoch !== event.epoch || run.body.playerId !== body.playerId) {
          report(event, 'bank', `bank for ${body.runId} has no earlier run by this player in this epoch`);
          break;
        }
        hourActions.push({ event, hour: run.body.round.hour });
        break;
      }
      case 'hour_final': {
        const { hour } = body;
        if (!Number.isSafeInteger(hour)) {
          report(event, 'hour', 'final is missing its hour');
          break;
        }
        const key = hourKey(event.epoch, hour);
        if (finals.has(key)) report(event, 'hour', `duplicate final for epoch/hour ${key}`);
        else finals.set(key, event);
        if (event.ts < boundary(hour)) report(event, 'hour', `final for epoch/hour ${key} is before the boundary`);
        break;
      }
    }
  }

  for (const ack of acks) {
    if (!jsonObject(ack) || typeof ack.key !== 'string' || !accepted(ack.status) || !own(ack, 'body')) {
      report(null, 'ack', 'invalid acknowledgement');
      continue;
    }
    const entries = keyed.get(ack.key) ?? [];
    if (entries.length !== 1) {
      report(entries[0], 'ack', `${ack.key}: expected one event, found ${entries.length}`);
    } else if (entries[0].outcome.status !== ack.status || !isDeepStrictEqual(entries[0].outcome.body, ack.body)) {
      report(entries[0], 'ack', `${ack.key}: status or body differs from the received acknowledgement`);
    }
  }
  for (const { event, hour } of hourActions) {
    if (event.ts < boundary(hour)) continue;
    const key = hourKey(event.epoch, hour);
    const final = finals.get(key);
    if (!final || final.id >= event.id) report(event, 'hour', `action at or after the boundary has no earlier final for epoch/hour ${key}`);
  }

  // A malformed export cannot safely be replayed as a ranking input.
  if (errors.some((error) => error.includes('[export]'))) return errors;

  for (const final of events.filter((event) => event.type === 'hour_final')) {
    const { hour, winner } = final.body;
    if (!Number.isSafeInteger(hour)) continue;
    const leading = rank(events, final.epoch, hour, { winner: true })[0];
    const expected = leading ? { playerId: leading.playerId, nick: leading.nick, height: leading.height, runId: leading.runId } : null;
    if (!isDeepStrictEqual(winner, expected)) {
      report(final, 'winner', `epoch/hour ${hourKey(final.epoch, hour)}: expected ${JSON.stringify(expected)}`);
    }
  }

  if (table !== undefined) {
    if (!jsonObject(table) || !Number.isSafeInteger(table.hour) || !Array.isArray(table.top) || !own(table, 'record')) {
      report(null, 'table', 'expected the hour, top and record from GET /api/table');
    } else {
      if (liveEpoch !== undefined && liveEpoch !== epoch) report(null, 'table', `operator epoch ${liveEpoch} differs from export epoch ${epoch}`);
      const top = rank(events, epoch, table.hour).slice(0, 10).map(({ nick, height, verify }, i) => ({ rank: i + 1, nick, height, verify }));
      const record = top.length ? { nick: top[0].nick, height: top[0].height, verify: top[0].verify } : null;
      if (!isDeepStrictEqual(table.top, top)) report(null, 'table', `unexpected top for epoch/hour ${hourKey(epoch, table.hour)}`);
      if (!isDeepStrictEqual(table.record, record)) report(null, 'table', `unexpected record for epoch/hour ${hourKey(epoch, table.hour)}`);
    }
  }
  return errors;
}

async function fetchSnapshot(url, operatorKey) {
  const base = new URL(url);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('--url must be an HTTP(S) server URL without credentials');
  }
  const headers = { authorization: `Bearer ${operatorKey}` };
  async function get(path, auth, read) {
    const res = await fetch(new URL(path, base), {
      headers: auth ? headers : undefined, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`GET ${path.split('?')[0]} returned HTTP ${res.status}`);
    return res[read]();
  }
  const getExport = async () => parseLines(await get('/api/op/export', true, 'text'), 'export');
  const tablePath = `/api/table?player=${randomUUID()}`;
  let before = await getExport();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const op = await get('/api/op/state', true, 'json');
    const liveEpoch = op?.server?.epoch;
    if (!Number.isSafeInteger(liveEpoch)) throw new Error('GET /api/op/state did not return server.epoch');
    let table;
    try {
      table = await get(tablePath, false, 'json');
    } catch (error) {
      return { events: before, error: error.message };
    }
    const events = await getExport();
    // Only compare a table bracketed by two identical exports. Reads and
    // other clients may append events while these requests are in flight.
    if (isDeepStrictEqual(before, events)) return { events, table, liveEpoch };
    before = events;
  }
  return { events: before, error: 'event export changed during the comparison; retry when writes are idle' };
}

async function main() {
  const { values } = parseArgs({
    options: {
      export: { type: 'string' }, acks: { type: 'string' }, table: { type: 'string' }, url: { type: 'string' },
    },
  });
  if (Boolean(values.export) === Boolean(values.url) || (values.url && values.table)) {
    throw new Error('use --export events.ndjson [--table table.json] or --url http://localhost:8080; both accept --acks acks.jsonl');
  }
  if (values.url && !process.env.OPERATOR_KEY) throw new Error('--url requires OPERATOR_KEY');
  const acks = values.acks ? parseLines(await readFile(values.acks, 'utf8'), 'acks') : [];
  const snapshot = values.url
    ? await fetchSnapshot(values.url, process.env.OPERATOR_KEY)
    : {
        events: parseLines(await readFile(values.export, 'utf8'), 'export'),
        table: values.table ? JSON.parse(await readFile(values.table, 'utf8')) : undefined,
      };
  const errors = verify(snapshot.events, acks, snapshot.table, snapshot.liveEpoch);
  if (snapshot.error) errors.push(`id - [table] ${snapshot.error}`);
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
    return;
  }
  console.log(`Verified ${snapshot.events.length} events and ${acks.length} acknowledgements${snapshot.table === undefined ? '' : ', including the hour table'}.`);
}

main().catch((error) => {
  console.error(`id - [input] ${error.message}`);
  process.exitCode = 1;
});
