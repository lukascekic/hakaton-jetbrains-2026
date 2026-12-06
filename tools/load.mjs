// Criterion 3 of task 06 and check P1 (docs/arhitektura.md, section 7): many
// players at once, every run played with the real simulation, every reply timed
// in this script and on the server (Server-Timing).
//
//   node tools/load.mjs --base http://localhost:8080 --model A [--seconds 60] [--acks acks.jsonl]
//   node tools/load.mjs --base http://localhost:8080 --model B [--players 100] [--runs 3] [--acks acks.jsonl]
//   node tools/load.mjs --base http://localhost:8080 --model burst [--players 30]
//
// Model A (criterion 3): 30 players, each sends a run every 5 s, the most the
//   contract allows per player. Pass: 95% of run replies under 300 ms on the server.
// Model B (P1, shortened): 100 players, each plays `--runs` runs and reports a
//   position every 2 s while "playing"; one iPad reads GET /api/tablet every
//   second. Pass: no error we did not cause, every acknowledged run is in the
//   export, 95% of run replies under 500 ms.
// Burst: every player sends one run at the same moment. Measured and written
//   down, not a pass condition (plan, "Provere i ko ih piše").
//
// Runs are played before the clock starts, so the script's own CPU does not
// land in the timings. With --acks every 2xx reply is written as one JSON line
// {key, status, body}, for tools/verify (order 06-1).
import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';

// sim/ and the test player, bundled once: bot.ts imports without extensions, which Node alone does not resolve.
const bundled = (await build({
  stdin: { contents: "export * from './sim/src/index.ts'; export { botRun } from './sim/test/bot.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
})).outputFiles[0].text;
const { replay, shapeOf, botRun } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString('base64')}`);

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = arg('--base', 'http://localhost:8080').replace(/\/+$/, '');
const model = arg('--model', 'A');
const seconds = Number(arg('--seconds', '60'));
const players = Number(arg('--players', model === 'B' ? '100' : '30'));
const runsEach = Number(arg('--runs', model === 'B' ? '3' : String(Math.max(1, Math.floor(seconds / 5)))));
const acksFile = arg('--acks', null);
const operatorKey = process.env.OPERATOR_KEY || 'dev-operator-key';
if (acksFile) writeFileSync(acksFile, '');

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const pct = (xs, p) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(xs.length * p))] : null);
const round2 = (x) => (x === null ? null : Math.round(x * 10) / 10);
const summary = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, p50: round2(pct(s, 0.5)), p95: round2(pct(s, 0.95)), max: round2(s.at(-1) ?? null) };
};

const stats = { runs: { client: [], server: [] }, pos: { client: [], server: [] }, tablet: { client: [], server: [] } };
const errors = {};
let sent = 0;
let accepted = 0;
const bump = (what) => { errors[what] = (errors[what] ?? 0) + 1; };

async function timed(kind, path, init) {
  const t0 = performance.now();
  let res;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch (err) {
    bump(`${kind}: network ${err.cause?.code ?? err.message}`);
    return null;
  }
  const ms = performance.now() - t0;
  const timing = /app;dur=([\d.]+)/.exec(res.headers.get('server-timing') ?? '');
  stats[kind].client.push(ms);
  if (timing) stats[kind].server.push(Number(timing[1]));
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status >= 300) bump(`${kind}: ${res.status} ${body?.error ?? ''}`.trim());
  return { status: res.status, body };
}

// ---- prepare: one round per player, the runs played in advance ----

const health = await fetch(`${base}/healthz`).then((r) => r.json());
const t0 = Date.now();
const packCache = new Map();
async function prepare() {
  const playerId = randomUUID();
  const nick = `Load-${playerId.slice(0, 4)}`;
  const r = await fetch(`${base}/api/round?player=${playerId}`).then((x) => x.json());
  let pack = packCache.get(r.packUrl);
  if (!pack) {
    pack = await fetch(`${base}${r.packUrl}`).then((x) => x.json());
    packCache.set(r.packUrl, pack);
  }
  const shape = shapeOf(pack);
  const ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  const runs = [];
  for (let i = 0; i < runsEach; i += 1) {
    // Different lengths, so the runs differ and some are long.
    const maxSteps = 600 + ((i * 1777 + playerId.charCodeAt(0) * 31) % 4800);
    const { inputs, steps } = botRun(ref, shape, r.config.sim, maxSteps);
    const end = replay(ref, shape, r.config.sim, inputs, steps, false);
    runs.push({
      runId: randomUUID(), playerId, nick, round: r.round, steps,
      inputs: inputs.map((x) => [x[0], x[1], x[2]]), claim: { height: end.height, hash: end.hash },
    });
  }
  return { playerId, nick, hour: r.round.hour, runs };
}
const all = [];
for (let i = 0; i < players; i += 1) all.push(await prepare());
console.error(`prepared ${players} players x ${runsEach} runs in ${Date.now() - t0} ms; server ${health.commit}, sim ${health.simVersion}`);

async function sendRun(run) {
  sent += 1;
  const r = await timed('runs', '/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(run) });
  if (r && r.status === 200) {
    accepted += 1;
    if (acksFile) appendFileSync(acksFile, `${JSON.stringify({ key: `run:${run.runId}`, status: 200, body: r.body })}\n`);
  }
}

// ---- run the model ----

const startedAt = Date.now();
let stop = false;
if (model === 'burst') {
  await Promise.all(all.map((p) => sendRun(p.runs[0])));
} else {
  // One iPad reads every second during model B.
  const tablet = model === 'B' ? (async () => {
    // The machine key no longer sees iPad links (task 10); a local server gives one through the development sign-in.
    const signedIn = await fetch(`${base}/api/op/dev-login`, { redirect: 'manual' }).catch(() => null);
    const session = /op_session=([^;]+)/.exec(signedIn?.headers.get('set-cookie') ?? '')?.[1];
    const headers = session ? { cookie: `op_session=${session}` } : { authorization: `Bearer ${operatorKey}` };
    const key = (await fetch(`${base}/api/op/state`, { headers }).then((r) => r.json()).catch(() => null))?.tabletUrl?.split('#k=')[1];
    if (!key) console.error('no iPad key: run model B against a local server without Google settings');
    while (!stop) {
      await timed('tablet', '/api/tablet', { headers: { 'x-display-key': key ?? '' } });
      await sleep(1000);
    }
  })() : Promise.resolve();

  await Promise.all(all.map(async (p, i) => {
    await sleep((i * 5000) / all.length); // spread the first sends over 5 s
    for (const run of p.runs) {
      const playFor = model === 'B' ? Math.min(run.steps / 60, 20) * 1000 : 0;
      for (let t = 0; t < playFor; t += 2000) {
        await timed('pos', '/api/pos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ playerId: p.playerId, nick: p.nick, hour: p.hour, height: Math.floor((run.claim.height * t) / Math.max(playFor, 1)) }) });
        await sleep(2000);
      }
      const at = Date.now();
      await sendRun(run);
      await sleep(Math.max(0, 5100 - (Date.now() - at))); // one run per 5 s per player
    }
  }));
  stop = true;
  await tablet;
}

const out = {
  model, base, commit: health.commit, simVersion: health.simVersion, players, runsEach,
  seconds: Math.round((Date.now() - startedAt) / 1000), sent, accepted, errors,
  runs: { client: summary(stats.runs.client), server: summary(stats.runs.server) },
  pos: { client: summary(stats.pos.client), server: summary(stats.pos.server) },
  tablet: { client: summary(stats.tablet.client), server: summary(stats.tablet.server) },
};
const limit = model === 'A' ? 300 : model === 'B' ? 500 : null;
const serverP95 = out.runs.server.p95;
out.pass = limit === null ? null : (accepted === sent && Object.keys(errors).length === 0 && serverP95 !== null && serverP95 < limit);
console.log(JSON.stringify(out));
process.exit(out.pass === false ? 1 : 0);
