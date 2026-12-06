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
//
// The server does not take POWER yet (task 06), so --base plays MOVE-only
// runs, and its control changes only a MOVE. With the swarm (sim version 2)
// the longest run ends when the swarm catches the player.
//
//   node tools/match.mjs --local [--per-engine 4]
//
// No server: in Chromium and WebKit the script plays runs with Air, a run with
// CONTINUE after its fall (restore at the fall step + 1, then more steps), and
// the longest run (probe settings without the swarm: 36000 steps, 6000
// inputs, alive), and compares every hash with Node's replay of the same inputs.
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { configFor, replay, shapeOf } from '../sim/src/index.ts';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = arg('--base', 'http://127.0.0.1:8080').replace(/\/+$/, '');
const local = args.includes('--local');
const perEngine = Number(arg('--per-engine', local ? '4' : '10'));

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

if (local) {
  const pack = JSON.parse(readFileSync(new URL('../content/kotlin.json', import.meta.url), 'utf8'));
  // Two pairs with two traps as well, so three-plate rows come up.
  const shape = { trapsPerPair: [...shapeOf(pack).trapsPerPair, 2, 1, 2] };
  const normal = { ...configFor(2) };
  const noSwarm = { ...normal, swarmStartMs: 700000 };
  let total = 0;
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await engine.launch();
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle });
    const jobs = [];
    for (let i = 0; i < perEngine; i += 1) jobs.push({ kind: 'air', seed: 1000 + i * 7919, config: normal });
    jobs.push({ kind: 'continue', seed: 424242, config: normal });
    jobs.push({ kind: 'longest', seed: 1830492211, config: noSwarm });
    for (const job of jobs) {
      const played = await page.evaluate(({ job, shape }) => {
        const S = globalThis.HakatonSim;
        const ref = { seed: job.seed, simVersion: S.SIM_VERSION };
        if (job.kind === 'longest') {
          const b = S.botRun(ref, shape, job.config, 36000);
          return { inputs: b.inputs, steps: b.steps, canContinue: false, result: S.replay(ref, shape, job.config, b.inputs, b.steps, false), live: b.result };
        }
        const b = S.botRun(ref, shape, job.config, 36000, { air: true, pick: job.kind === 'air' || job.seed % 2 === 0 ? 'right' : 'random', seed: job.seed });
        if (job.kind === 'air') return { inputs: b.inputs, steps: b.steps, canContinue: false, result: S.replay(ref, shape, job.config, b.inputs, b.steps, false), live: b.result };
        // CONTINUE as the phone does it: restore with [k, 3, 0] at k + 1, then go on stepping.
        const k = b.result.fellAtStep;
        const inputs = [...b.inputs, [k, 3, 0]];
        const run = S.restore(ref, shape, job.config, inputs, k + 1);
        const alive = S.view(run).alive;
        for (let n = 0; n < 1200; n += 1) S.step(run, []);
        return { inputs, steps: k + 1201, canContinue: true, result: S.replay(ref, shape, job.config, inputs, k + 1201, true), live: S.result(run), revived: alive };
      }, { job, shape });
      const node = replay({ seed: job.seed, simVersion: 2 }, shape, job.config, played.inputs, played.steps, played.canContinue);
      const powers = played.inputs.filter((x) => x[1] === 2).length;
      const continues = played.inputs.filter((x) => x[1] === 3).length;
      let ok = node.hash === played.result.hash && played.live.hash === played.result.hash && played.result.height > 0;
      if (job.kind === 'air') ok &&= powers > 0;
      if (job.kind === 'continue') ok &&= continues === 1 && played.revived === true;
      if (job.kind === 'longest') ok &&= played.steps === 36000 && played.inputs.length === 6000 && played.result.alive;
      total += 1;
      check(ok, `${name} ${job.kind}: ${played.steps} steps, ${played.inputs.length} inputs (${powers} POWER, ${continues} CONTINUE), height ${played.result.height}, alive ${played.result.alive}, hash ${played.result.hash}${node.hash === played.result.hash ? ' = Node' : ` != Node ${node.hash}`}`);
    }
    await browser.close();
  }
  console.log(failures.length === 0 ? `MATCH --local: PASS, ${total} runs` : `MATCH --local: FAIL, ${failures.length} problem(s)`);
  process.exit(failures.length === 0 ? 0 : 1);
}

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
        if (played.inputs[j][1] !== 1) continue; // the control changes a MOVE only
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
