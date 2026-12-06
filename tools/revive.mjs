// Criterion 7 of task 06 through the HTTP paths, with the real simulation:
// a player falls, opens a revive, a new player answers and survives 900 steps,
// the first player continues with CONTINUE at the fall step and sends the run
// with the permit. Pass: the server replays the continued run to the same
// height (no mismatch), spends the permit, puts the run on the table, and the
// revive ends as used. The two phones are played by the test bot here; K-2
// does the same by hand.
//
//   node tools/revive.mjs --base http://localhost:8080 --key <OPERATOR_KEY>
//   node tools/revive.mjs --base https://hakaton.autoservisx.rs --key <OPERATOR_KEY>   (writes 2 players and 1 run)
//
// With --key the script first checks that revives are on (an admin switches them on in the panel).
import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
const arg = (n, f) => (args.includes(n) ? args[args.indexOf(n) + 1] : f);
const base = arg('--base', 'http://localhost:8080').replace(/\/+$/, '');
const key = arg('--key', process.env.OPERATOR_KEY || '');
const b = (await build({ stdin: { contents: "export * from './sim/src/index.ts'; export { botRun } from './sim/test/bot.ts';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent' })).outputFiles[0].text;
const { replay, shapeOf, botRun, SIM_VERSION } = await import(`data:text/javascript;base64,${Buffer.from(b).toString('base64')}`);
const out = { sim: SIM_VERSION };
const j = async (method, path, body, auth) => { const r = await fetch(`${base}${path}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
try {
  if (key) {
    const st = (await j('GET', '/api/op/state', null, true)).body;
    // Contract v5 (task 10): only an admin changes settings. The key reads; revives are on by default.
    out.settings = st?.settings ?? null;
    if (st?.settings && !st.settings.reviveEnabled) {
      console.error('Revives are off: an admin switches them on in the operator panel, then run this again.');
      process.exit(1);
    }
  }
  const fallen = randomUUID();
  const r = (await j('GET', `/api/round?player=${fallen}`)).body;
  const pack = await (await fetch(`${base}${r.packUrl}`)).json();
  const shape = shapeOf(pack), ref = { seed: r.round.seed, simVersion: r.round.simVersion };
  out.reviveInConfig = r.config.reviveEnabled;
  const played = botRun(ref, shape, r.config.sim, 36000, { pick: 'random', seed: 7 });
  const first = replay(ref, shape, r.config.sim, played.inputs, played.steps, false);
  const f = first.fellAtStep;
  out.firstRun = { steps: played.steps, height: first.height, fellAtStep: f, alive: first.alive };
  const runId = randomUUID(), reviveId = randomUUID();
  out.open = (await j('POST', '/api/revive', { reviveId, playerId: fallen, nick: 'Proba-pad', runId, round: r.round, atStep: f, height: first.height })).status;
  const recruit = randomUUID();
  const rr = (await j('GET', `/api/round?player=${recruit}`)).body;
  out.claim = (await j('POST', `/api/revive/${reviveId}/claim`, { playerId: recruit, nick: 'Proba-regrut' })).status;
  const rb = botRun({ seed: rr.round.seed, simVersion: rr.round.simVersion }, shape, rr.config.sim, 900);
  out.recruitSteps = rb.steps;
  const ready = await j('POST', `/api/revive/${reviveId}/ready`, { playerId: recruit, round: rr.round, steps: 900, inputs: rb.inputs.filter((x) => x[0] < 900) });
  out.ready = [ready.status, ready.body?.state ?? ready.body?.error];
  // The fallen player goes on: its inputs up to the fall, CONTINUE at the fall step, then 1200 more steps with no input.
  const before = played.inputs.filter((x) => x[0] <= f).map((x) => [x[0], x[1], x[2]]);
  const inputs = [...before, [f, 3, 0]].sort((a, c) => a[0] - c[0]);
  const steps = f + 1200;
  const cont = replay(ref, shape, r.config.sim, inputs, steps, true);
  out.continued = { height: cont.height, alive: cont.alive, fellAtStep: cont.fellAtStep, steps: cont.steps };
  const run = { runId, playerId: fallen, nick: 'Proba-pad', round: r.round, steps, inputs, claim: { height: cont.height, hash: cont.hash }, permit: { kind: 'revive', id: reviveId } };
  const acc = await j('POST', '/api/run', run);
  out.run = [acc.status, acc.body];
  out.status = (await j('GET', `/api/revive/${reviveId}`)).body.state;
  const again = await j('POST', '/api/run', { ...run, runId: randomUUID() });
  out.secondWithSamePermit = [again.status, again.body?.permitUsed, again.body?.mismatch, again.body?.height];
} finally { /* nothing to stop */ }
const ok = out.ready?.[0] === 200 && out.run?.[0] === 200 && out.run[1].permitUsed === true && out.run[1].mismatch === false
  && out.run[1].height === out.continued.height && out.status === 'used';
out.pass = ok;
console.log(JSON.stringify(out));
process.exit(ok ? 0 : 1);
