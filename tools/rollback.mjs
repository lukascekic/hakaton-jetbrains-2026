// The rollback probe before the first deploy of task 06 (challenge 06,
// finding 1): can the version that runs now read the event table after the
// new version has written to it?
//
//   node tools/rollback.mjs --old <folder with an old build> [--data <copy of the data folder>]
//
// The old build is any commit built into its own folder (git archive <sha>,
// then vite build and node server/build.mjs there). Without --data the probe
// makes its own: the old version accepts a few runs first.
//
// Steps, on one data folder:
//  1. old version: (runs, unless --data) then a snapshot of what the operator and the iPad see;
//  2. new version (this checkout's build): a nick change, a settings change, hiding a player;
//  3. old version again: the snapshot must show the same runs, the same table
//     apart from the hidden player, and the new settings; it must start at all.
// It prints both snapshots and what differs.
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const oldDir = arg('--old', null);
if (!oldDir) {
  console.error('usage: node tools/rollback.mjs --old <folder with an old build> [--data <data folder copy>]');
  process.exit(2);
}
const dataDir = mkdtempSync(join(tmpdir(), 'hakaton-rollback-'));
if (arg('--data', null)) cpSync(resolve(arg('--data', null)), dataDir, { recursive: true });
const port = 18900 + Math.floor(Math.random() * 90);
const base = `http://localhost:${port}`;
const operatorKey = randomBytes(16).toString('hex');
const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, OPERATOR_KEY: operatorKey, EVENT_SECRET: randomBytes(32).toString('hex') };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Contract v4 takes the operator key; contract v5 (task 10) takes an admin sign-in, here the
// development one, which exists only outside production and without Google settings.
let session = null;
async function signIn() {
  const r = await fetch(`${base}/api/op/dev-login`, { redirect: 'manual' });
  const m = /op_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '');
  session = m ? m[1] : null;
}
const authHeaders = () => (session ? { cookie: `op_session=${session}`, origin: base } : { authorization: `Bearer ${operatorKey}` });
const op = (method, path, body) => fetch(`${base}${path}`, {
  method, headers: { ...authHeaders(), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function serve(folder, label) {
  const proc = spawn(process.execPath, [join(folder, 'server/dist/main.mjs')], { cwd: folder, env: { ...env, APP_VERSION: label }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  proc.stderr.on('data', (d) => { err += d; });
  for (let i = 0; i < 100; i += 1) {
    if (proc.exitCode !== null) return { proc, started: false, err };
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, started: true, err }; } catch { /* not yet */ }
    await sleep(50);
  }
  return { proc, started: false, err };
}
const stop = (proc) => new Promise((ok) => { if (proc.exitCode !== null) ok(); else { proc.once('exit', ok); proc.kill('SIGTERM'); } });

async function snapshot() {
  const state = (await op('GET', '/api/op/state')).body;
  const key = state.tabletUrl.split('#k=')[1];
  const tablet = await (await fetch(`${base}/api/tablet`, { headers: { 'x-display-key': key } })).json();
  return {
    epoch: state.server.epoch, events: state.server.events, settings: state.settings,
    runsTotal: state.stats.runsTotal, playersTotal: state.stats.playersTotal, mismatches: state.stats.mismatches,
    table: tablet.table.map((r) => `${r.nick}:${r.height}`),
  };
}

const report = { old: oldDir };
const players = [];

// 1. The old version, with runs of its own.
let s = await serve(resolve(oldDir), 'old');
if (!s.started) throw new Error(`old version did not start: ${s.err}`);
if (!arg('--data', null)) {
  const bundled = (await build({
    stdin: { contents: "export * from './sim/src/index.ts'; export { botRun } from './sim/test/bot.ts';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
  })).outputFiles[0].text;
  const { replay, shapeOf, botRun } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString('base64')}`);
  for (const nick of ['Mika', 'Jana', 'Luka']) {
    const playerId = randomUUID();
    players.push(playerId);
    const r = await (await fetch(`${base}/api/round?player=${playerId}`)).json();
    const pack = await (await fetch(`${base}${r.packUrl}`)).json();
    const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
    const { inputs, steps } = botRun(ref, shapeOf(pack), r.config.sim, 1200 + nick.length * 300);
    const end = replay(ref, shapeOf(pack), r.config.sim, inputs, steps, false);
    const res = await fetch(`${base}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runId: randomUUID(), playerId, nick, round: r.round, steps, inputs, claim: { height: end.height, hash: end.hash } }) });
    if (res.status !== 200) throw new Error(`old version refused a run: ${res.status}`);
  }
}
report.before = await snapshot();
await stop(s.proc);

// 2. The new version writes what it can write today.
s = await serve(process.cwd(), 'new');
if (!s.started) throw new Error(`new version did not start: ${s.err}`);
await signIn();
const writes = {};
writes.settings = (await op('PUT', '/api/op/settings', { changeId: randomUUID(), settings: { ...report.before.settings, difficulty: 3, eventName: 'Rollback probe', reviveEnabled: true, bankRequired: true } })).status;
if (!players[0]) {
  // With --data the runs are someone else's: take a player from the new version's export.
  const lines = (await (await fetch(`${base}/api/op/export`, { headers: { authorization: `Bearer ${operatorKey}` } })).text()).trim().split('\n');
  const run = lines.map((l) => JSON.parse(l)).find((e) => e.type === 'run_accepted');
  if (run) players.push(run.body.playerId);
}
if (players[0]) writes.hide = (await op('POST', '/api/op/hide', { changeId: randomUUID(), playerId: players[0], hidden: true })).status;
writes.nick = (await fetch(`${base}/api/player`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changeId: randomUUID(), playerId: randomUUID(), nick: 'Novi' }) })).status;
report.writes = writes;
report.afterNew = await snapshot();
const types = new Set((await (await fetch(`${base}/api/op/export`, { headers: { authorization: `Bearer ${operatorKey}` } })).text()).trim().split('\n').map((l) => JSON.parse(l).type));
report.eventTypes = [...types].sort();
await stop(s.proc);
session = null;

// 3. The old version again, on the same table.
s = await serve(resolve(oldDir), 'old-again');
report.oldStartsAgain = s.started;
if (s.started) {
  report.afterBack = await snapshot();
  await stop(s.proc);
} else {
  report.oldError = s.err.slice(0, 400);
}

const a = report.afterNew;
const b = report.afterBack;
report.same = b ? {
  runsTotal: a.runsTotal === b.runsTotal, playersTotal: a.playersTotal === b.playersTotal, epoch: a.epoch === b.epoch,
  table: JSON.stringify(a.table) === JSON.stringify(b.table), settings: JSON.stringify(a.settings) === JSON.stringify(b.settings),
} : null;
report.pass = Boolean(b) && Object.values(report.same).every(Boolean);
console.log(JSON.stringify(report, null, 1));
rmSync(dataDir, { recursive: true, force: true });
process.exit(report.pass ? 0 : 1);
