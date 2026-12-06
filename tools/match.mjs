// Check 2 (task 04): the server's result equals the phone's.
//
//   node tools/match.mjs --base http://127.0.0.1:8080 [--per-engine 10]
//
// For each browser engine (Chromium, WebKit) the script loads sim/ into a
// blank page and, per run: takes a fresh player id, reads a round descriptor
// and its config from the server (GET /api/round), plays the run inside the
// browser with the test player from sim/test/bot.ts (at most one MOVE every
// 6 steps, as the recorder), and sends it (POST /api/run). A run passes when
// the server answers verify "replay", mismatch false, on table, height > 0,
// and when Node's own replay of the same inputs gives the browser's hash.
// Lengths vary, and one run per engine is the longest allowed: 36000 steps,
// 6000 inputs, alive at the end.
//
// Two controls must fail the match: a run with one changed input sent with
// the original claim, and a run with a false height. Both must come back
// with mismatch true and the server's own height.
//
// Real phones and Safari on the Macs are checked by hand (task 04 plan).
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { replay } from '../sim/src/index.ts';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = arg('--base', 'http://127.0.0.1:8080').replace(/\/+$/, '');
const perEngine = Number(arg('--per-engine', '10'));

const failures = [];
const check = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures.push(text);
};

async function getJson(path, init) {
  const res = await fetch(`${base}${path}`, init);
  const body = await res.json().catch(() => null);
  return { status: res.status, contract: res.headers.get('x-contract-version'), body };
}

const bundle = (await build({
  stdin: {
    contents: "export * from './sim/src/index.ts'; export { botRun } from './sim/test/bot.ts';",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  globalName: 'HakatonSim',
  write: false,
  target: 'es2020',
})).outputFiles[0].text;

const health = await getJson('/healthz');
check(health.status === 200 && health.contract !== null, `server answers at ${base} (commit ${health.body?.commit}, contract ${health.contract})`);

async function newRound() {
  const playerId = randomUUID();
  const r = await getJson(`/api/round?player=${playerId}`);
  if (r.status !== 200) throw new Error(`GET /api/round: ${r.status} ${JSON.stringify(r.body)}`);
  const pack = await (await fetch(`${base}${r.body.packUrl}`)).json();
  return { playerId, round: r.body.round, config: r.body.config, pack };
}

async function send(playerId, round, run, claim) {
  const runId = randomUUID();
  const body = { runId, playerId, nick: `match-${runId.slice(0, 4)}`, round, steps: run.steps, inputs: run.inputs, claim };
  return getJson('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

let total = 0;
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle });
  for (let i = 0; i < perEngine + 2; i += 1) {
    const { playerId, round, config, pack } = await newRound();
    const maxSteps = i === 0 ? 36000 : 600 + ((i * 2711) % 9000);
    const played = await page.evaluate(({ round, config, pack, maxSteps }) => {
      const S = globalThis.HakatonSim;
      const ref = { seed: round.seed, simVersion: round.simVersion };
      const shape = S.shapeOf(pack);
      const { inputs, steps } = S.botRun(ref, shape, config.sim, maxSteps);
      const result = S.replay(ref, shape, config.sim, inputs, steps, false);
      return { inputs, steps, result };
    }, { round, config, pack, maxSteps });
    const nodeResult = replay({ seed: round.seed, simVersion: round.simVersion }, { trapsPerPair: pack.pairs.map((p) => p.traps.length) }, config.sim, played.inputs, played.steps, false);
    const claim = { height: played.result.height, hash: played.result.hash };

    if (i < perEngine) {
      total += 1;
      const res = await send(playerId, round, played, claim);
      const b = res.body ?? {};
      const ok = res.status === 200 && b.verify === 'replay' && b.mismatch === false && b.onTable === true
        && b.height === claim.height && claim.height > 0 && played.inputs.length >= 10 && nodeResult.hash === claim.hash;
      check(ok, `${name} run ${i + 1}: ${played.steps} steps, ${played.inputs.length} inputs, height ${claim.height}, alive ${played.result.alive} -> ${res.status} verify ${b.verify} mismatch ${b.mismatch} onTable ${b.onTable}${nodeResult.hash === claim.hash ? '' : ' (Node replay differs)'}`);
    } else if (i === perEngine) {
      // One changed input often changes nothing: the next MOVE steers Kodee back
      // onto the same platform. Take the first input from the middle on whose
      // change Node's own replay says does change the outcome.
      const ref = { seed: round.seed, simVersion: round.simVersion };
      const shape = { trapsPerPair: pack.pairs.map((p) => p.traps.length) };
      let changed = null;
      for (let j = played.inputs.length >> 1; j < played.inputs.length && changed === null; j += 1) {
        const c = played.inputs.map((x, k) => (k === j ? [x[0], x[1], (x[2] + 512) % 1024] : x));
        if (replay(ref, shape, config.sim, c, played.steps, false).hash !== claim.hash) changed = c;
      }
      if (changed === null) {
        check(false, `${name} control: no single changed input alters this run`);
      } else {
        const res = await send(playerId, round, { steps: played.steps, inputs: changed }, claim);
        check(res.status === 200 && res.body?.mismatch === true, `${name} control: one changed input -> mismatch ${res.body?.mismatch}`);
      }
    } else {
      const res = await send(playerId, round, played, { height: claim.height + 500, hash: claim.hash });
      check(res.status === 200 && res.body?.mismatch === true && res.body?.height === claim.height, `${name} control: false height ${claim.height + 500} -> server height ${res.body?.height}, mismatch ${res.body?.mismatch}`);
    }
  }
  await browser.close();
}

console.log(failures.length === 0 ? `MATCH: PASS, ${total} runs` : `MATCH: FAIL, ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
