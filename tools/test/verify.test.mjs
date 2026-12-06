import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../verify.mjs', import.meta.url));
const hour = 495922;
const time = hour * 3_600_000;
const cutoff = time + 3_720_000;
const event = (id, type, body, { key = null, outcome = null, ts = time, epoch = 1 } = {}) =>
  ({ id, ts, type, key, epoch, body, outcome });
const cmd = (id, type, key, body, result, options) =>
  event(id, type, body, { key, outcome: { status: 200, body: result }, ...options });
const start = () => event(1, 'server_started', { simVersion: 1, verifyMode: 'replay' });

const run = (id, runId, playerId, { height = 30, why = null, verify = 'replay', permit = null, ...options } = {}) => {
  const body = { runId, playerId, nick: playerId, round: { hour }, ...(permit && { permit: { kind: 'revive', id: permit } }) };
  return cmd(id, 'run_accepted', `run:${runId}`, body, {
    runId, status: 'accepted', hour, height, verify, why, permitUsed: permit !== null, onTable: why === null,
  }, options);
};
const bank = (id, bankId, onTable = true, options) =>
  cmd(id, 'banked', `bank:${bankId}`, { bankId, runId: 'one', playerId: 'Mika' }, {
    runId: 'one', bankId, onTable, status: 'banked',
  }, options);
const claim = (id, playerId = 'Jana') => cmd(id, 'revive_claimed', `revive.claim:call:${playerId}`, { playerId }, { reviveId: 'call' });
const ready = (id) => cmd(id, 'revive_ready', 'revive.ready:call', { playerId: 'Jana' }, { reviveId: 'call' });
const finish = (id, winner, options) => event(id, 'hour_final', { hour, winner }, { ts: cutoff, ...options });
const hide = (id, playerId, ts) =>
  cmd(id, 'player_hidden', `op.hide:${id}`, { playerId, hidden: true }, { playerId, hidden: true }, { ts });
const mika = { playerId: 'Mika', nick: 'Mika', height: 30, runId: 'one' };

function check(events, { acks, table } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hakaton-verify-test-'));
  try {
    function save(name, data) {
      const file = join(dir, name);
      writeFileSync(file, data);
      return file;
    }
    const asLines = (rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
    const args = ['--export', save('events.ndjson', asLines(events))];
    if (acks) args.push('--acks', save('acks.jsonl', asLines(acks)));
    if (table) args.push('--table', save('table.json', JSON.stringify(table)));
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 5000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function passes(events, options) {
  const result = check(events, options);
  assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
  assert.match(result.stdout, /Verified \d+ events/);
}

function fails(events, id, checkName, options) {
  const result = check(events, options);
  assert.equal(result.status, 1, result.stdout || String(result.error ?? ''));
  const errors = result.stderr.trim().split('\n');
  assert.ok(errors.length > 0 && errors.every((error) => error.startsWith(`id ${id} [${checkName}]`)), result.stderr);
}

test('1: consecutive IDs and unique non-null keys', () => {
  passes([start(), run(2, 'one', 'Mika'), run(3, 'two', 'Jana')]);
  fails([start(), run(3, 'one', 'Mika')], 3, 'sequence');
  fails([start(), run(2, 'one', 'Mika'), run(3, 'one', 'Mika')], 3, 'sequence');
});

test('2: acknowledgements match stored status and JSON independent of property order', () => {
  const row = run(2, 'one', 'Mika');
  const ack = { key: row.key, status: 200, body: Object.fromEntries(Object.entries(row.outcome.body).reverse()) };
  const events = [start(), row];
  passes(events, { acks: [ack, ack] });
  fails(events, '-', 'ack', { acks: [{ ...ack, key: 'run:missing' }] });
  fails(events, 2, 'ack', { acks: [{ ...ack, status: 201 }] });
  fails(events, 2, 'ack', { acks: [{ ...ack, body: { ...ack.body, height: 31 } }] });
});

test('3: different run keys cannot spend the same permit', () => {
  passes([start(), run(2, 'one', 'Mika', { permit: 'call' }), run(3, 'two', 'Mika', { permit: 'other' })]);
  fails([start(), run(2, 'one', 'Mika', { permit: 'call' }), run(3, 'two', 'Mika', { permit: 'call' })], 3, 'permit');
});

test('4: a revive has one earlier claim and at most one ready', () => {
  passes([start(), claim(2), ready(3)]);
  fails([start(), claim(2), claim(3, 'Iva')], 3, 'revive');
  fails([start(), ready(2), claim(3)], 2, 'revive');
  const duplicate = ready(4);
  fails([start(), claim(2), ready(3), { ...duplicate, key: 'revive.ready:duplicate' }], 4, 'revive');
});

test('5: a new bank key may acknowledge a previously banked run without changing its outcome', () => {
  const initial = [start(), run(2, 'one', 'Mika', { why: 'needs_bank' }), bank(3, 'first')];
  passes([...initial, bank(4, 'second')]);
  fails([...initial, bank(4, 'second', false)], 4, 'bank');
});

test('6: one final per epoch and hour, before actions at the boundary', () => {
  const initial = [start(), run(2, 'one', 'Mika')];
  const late = run(4, 'two', 'Jana', { why: 'late', ts: cutoff });
  passes([...initial, finish(3, mika), late, finish(5, null, { epoch: 2 })]);
  fails([...initial, finish(3, mika), finish(4, mika)], 4, 'hour');
  fails([...initial, { ...late, id: 3 }, finish(4, mika)], 3, 'hour');
  fails([...initial, { ...late, id: 3 }], 3, 'hour');
});

test('7: calculate the winner from pre-boundary bank, visibility and replay order', () => {
  const initial = [
    start(),
    run(2, 'one', 'Mika', { why: 'needs_bank' }),
    run(3, 'two', 'Jana'),
    run(4, 'three', 'Mika', { height: 99, verify: 'bounds' }),
    run(5, 'four', 'Iva', { height: 99 }),
    hide(6, 'Iva', cutoff - 2),
    bank(7, 'first', true, { ts: cutoff - 1 }),
  ];
  passes([...initial, finish(8, mika), hide(9, 'Mika', cutoff)]);
  fails([...initial, finish(8, { ...mika, playerId: 'Jana', nick: 'Jana', runId: 'two' })], 8, 'winner');
  fails([...initial.slice(0, -1), finish(7, mika)], 7, 'winner');
});

test('8: compare current table and record across reset, rename, bank and hide', () => {
  const events = [
    start(),
    run(2, 'old', 'Iva', { height: 100 }),
    cmd(3, 'event_reset', 'op.reset:1', {}, { epoch: 2 }),
    run(4, 'one', 'Mika', { epoch: 2, why: 'needs_bank' }),
    run(5, 'two', 'Jana', { epoch: 2, height: 40 }),
    bank(6, 'first', true, { epoch: 2 }),
    hide(7, 'Jana', time),
    cmd(8, 'player_named', 'player:1', { playerId: 'Mika', nick: 'New' }, { status: 'saved' }, { epoch: 2 }),
  ];
  const record = { nick: 'New', height: 30, verify: 'replay' };
  const table = { hour, top: [{ rank: 1, ...record }], record };
  passes(events, { table });
  fails(events, '-', 'table', { table: { ...table, record: null } });
  fails(events, '-', 'table', { table: { ...table, top: [] } });
});
