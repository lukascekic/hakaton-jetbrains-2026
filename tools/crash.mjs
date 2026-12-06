// Criterion 1 of task 06 and check P3, without Docker: 200 runs are sent,
// the server process gets kill -9 in the middle of sending, five times, and
// once it dies on purpose right after a commit (FAULT_EXIT_AFTER_COMMIT=1).
// A supervisor starts it again each time, as the container's restart policy
// does. The senders behave like phones: a run is sent until a reply from our
// server arrives (ugovor, section 1). Pass: every run is in the event table
// exactly once, every reply a sender got matches the stored outcome, and no
// acknowledged run is missing.
//
//   npm run build && node tools/crash.mjs [--runs 200] [--players 40] [--kills 5]
//
// tools/kill.mjs (task 04) does the same against the real image under the
// container limits, where Docker exists.
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const totalRuns = Number(arg('--runs', '200'));
const players = Number(arg('--players', '40'));
const kills = Number(arg('--kills', '5'));

const bundled = (await build({
  stdin: { contents: "export * from './sim/src/index.ts'; export { botRun } from './sim/test/bot.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
})).outputFiles[0].text;
const { replay, shapeOf, botRun } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString('base64')}`);

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const dataDir = mkdtempSync(join(tmpdir(), 'hakaton-crash-'));
const port = 18600 + Math.floor(Math.random() * 300);
const base = `http://localhost:${port}`;
const operatorKey = randomBytes(16).toString('hex');
const baseEnv = { ...process.env, PORT: String(port), DATA_DIR: dataDir, OPERATOR_KEY: operatorKey, EVENT_SECRET: randomBytes(32).toString('hex'), APP_VERSION: 'crash-check' };

// ---- the supervisor ----
let proc = null;
let starts = 0;
async function start(extra = {}, mayDie = false) {
  proc = spawn(process.execPath, ['server/dist/main.mjs'], { env: { ...baseEnv, ...extra }, stdio: 'ignore' });
  starts += 1;
  for (let i = 0; i < 100; i += 1) {
    if (mayDie && (proc.exitCode !== null || proc.signalCode !== null)) return;
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch { /* not up yet */ }
    await sleep(50);
  }
  throw new Error('server did not come up');
}
const died = () => new Promise((ok) => (proc.exitCode !== null || proc.signalCode !== null ? ok() : proc.once('exit', ok)));

// ---- the senders, phone rule ----
let inFlight = 0;
let replies = 0;
const acks = new Map(); // key -> body of the first 2xx reply
const canon = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v)
  : Array.isArray(v) ? `[${v.map(canon).join(',')}]`
    : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`);
const mismatchedReplies = [];

async function sendUntilAnswered(run) {
  const key = `run:${run.runId}`;
  for (let attempt = 0; ; attempt += 1) {
    inFlight += 1;
    try {
      const res = await fetch(`${base}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(run) });
      if (!res.headers.has('x-contract-version')) throw new Error('not our server');
      const body = await res.json();
      if (res.status === 429) { await sleep((body.retryAfterSec ?? 1) * 1000); continue; }
      if (res.status >= 500) throw new Error(`${res.status}`);
      replies += 1;
      if (res.status !== 200) throw Object.assign(new Error(`refused ${res.status} ${body.error}`), { final: true });
      if (acks.has(key) && canon(acks.get(key)) !== canon(body)) mismatchedReplies.push(key);
      if (!acks.has(key)) acks.set(key, body);
      return;
    } catch (err) {
      if (err.final) throw err;
      await sleep(200 + Math.min(attempt, 5) * 200);
    } finally {
      inFlight -= 1;
    }
  }
}

await start();

// Rounds and runs, prepared before any kill.
const prepared = [];
const perPlayer = Math.ceil(totalRuns / players);
for (let p = 0; p < players && prepared.length < totalRuns; p += 1) {
  const playerId = randomUUID();
  const r = await (await fetch(`${base}/api/round?player=${playerId}`)).json();
  const pack = await (await fetch(`${base}${r.packUrl}`)).json();
  const shape = shapeOf(pack);
  const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  const mine = [];
  for (let i = 0; i < perPlayer && prepared.length + mine.length < totalRuns; i += 1) {
    const { inputs, steps } = botRun(ref, shape, r.config.sim, 600 + ((i * 911 + p * 97) % 3000));
    const end = replay(ref, shape, r.config.sim, inputs, steps, false);
    mine.push({ runId: randomUUID(), playerId, nick: `Crash-${p}`, round: r.round, steps, inputs: inputs.map((x) => [x[0], x[1], x[2]]), claim: { height: end.height, hash: end.hash } });
  }
  prepared.push(mine);
}
const allRuns = prepared.flat();
console.error(`prepared ${allRuns.length} runs for ${prepared.length} players; data in ${dataDir}`);

// Every player sends its runs one after another, a run every 5 s at most.
const sending = Promise.all(prepared.map(async (mine, i) => {
  await sleep((i * 5000) / prepared.length);
  for (const run of mine) {
    const at = Date.now();
    await sendUntilAnswered(run);
    await sleep(Math.max(0, 5100 - (Date.now() - at)));
  }
}));

// Kills while sending: five times kill -9, then once a death right after a commit.
const log = [];
/** Waits until at least one request is on its way, so the kill lands in the middle of sending. */
async function whileSending() {
  const until = Date.now() + 5000;
  while (inFlight === 0 && Date.now() < until) await new Promise((ok) => setImmediate(ok));
}
for (let k = 0; k < kills; k += 1) {
  await sleep(2500 + Math.random() * 1500);
  await whileSending();
  const flying = inFlight;
  const answeredBefore = replies;
  proc.kill('SIGKILL');
  await died();
  log.push({ kill: k + 1, signal: 'SIGKILL', requestsInFlight: flying, repliesSoFar: answeredBefore });
  await start();
}

// The controlled death: a process that writes the next command's event and dies before it answers.
await sleep(1500);
proc.kill('SIGKILL');
await died();
await start({ FAULT_EXIT_AFTER_COMMIT: '1' }, true);
await died();
const flying = inFlight;
log.push({ kill: kills + 1, signal: 'FAULT_EXIT_AFTER_COMMIT', requestsInFlight: flying, repliesSoFar: replies });
await start();

await sending;

// ---- the check: from the export, not from the server's own answers ----
const exportText = await (await fetch(`${base}/api/op/export`, { headers: { authorization: `Bearer ${operatorKey}` } })).text();
proc.kill('SIGTERM');
await died();
const events = exportText.trim().split('\n').map((l) => JSON.parse(l));
const byKey = new Map();
for (const e of events) if (e.key) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e]);
const missing = [];
const doubled = [];
const differs = [];
for (const run of allRuns) {
  const key = `run:${run.runId}`;
  const found = byKey.get(key) ?? [];
  if (found.length === 0) missing.push(key);
  if (found.length > 1) doubled.push(key);
  if (found[0] && acks.has(key) && canon(found[0].outcome.body) !== canon(acks.get(key))) differs.push(key);
}
const idsConsecutive = events.every((e, i) => i === 0 || e.id === events[i - 1].id + 1);
const serverStarts = events.filter((e) => e.type === 'server_started').length;
// The controlled death must hit a run_accepted: the event right before the next server_started.
const faultIdx = events.findIndex((e, i) => e.type === 'server_started' && i > 0 && events.filter((x, j) => j < i && x.type === 'server_started').length === kills + 1);
const hitBeforeFaultRestart = faultIdx > 0 ? events[faultIdx - 1].type : null;

const out = {
  runs: allRuns.length, acknowledged: acks.size, events: events.length, serverStarts, processStarts: starts,
  kills: log, missing: missing.length, doubled: doubled.length, outcomeDiffers: differs.length, repliesThatChanged: mismatchedReplies.length,
  idsConsecutive, controlledDeathHit: hitBeforeFaultRestart,
};
out.pass = out.missing === 0 && out.doubled === 0 && out.outcomeDiffers === 0 && out.repliesThatChanged === 0 && out.acknowledged === allRuns.length
  && idsConsecutive && serverStarts === starts && log.every((k) => k.requestsInFlight > 0) && hitBeforeFaultRestart === 'run_accepted';
console.log(JSON.stringify(out));
rmSync(dataDir, { recursive: true, force: true });
process.exit(out.pass ? 0 : 1);
