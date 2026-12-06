// Check 3 (task 04): a confirmed write survives kill -9 of the server process.
//
//   node tools/kill.mjs --local [--rounds 3]
//
// Local mode builds the image from `git archive HEAD` with deploy/Dockerfile,
// runs it under the limits of deploy/compose.yml (read-only root, user node,
// 256 MB, half a CPU, no capabilities, tini, restart unless-stopped) on a
// throwaway volume, then for each round: reads /healthz, kills the node
// process with SIGKILL, waits for the container to come back, and checks that
// every earlier event is still there. Then it runs the backup script from
// task 03 once on the same volume and reads the copy with inspect.js, and
// times the longest allowed replay inside the same limits.
//
// Phase 2 adds criterion 3 proper: a real run is sent before the kills and must
// stay on the iPad page (GET /api/tablet) after each of them; and a second
// container runs with FAULT_EXIT_AFTER_COMMIT=1: the run is written, the
// process dies before the reply, and the same request after the restart gets
// the stored outcome, with exactly one run event.
//
// The public mode (ssh, no fault switches) comes with the deploy, task 06.
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { replay } from '../sim/src/index.ts';

const args = process.argv.slice(2);
if (!args.includes('--local')) {
  console.error('usage: node tools/kill.mjs --local [--rounds N]');
  process.exit(2);
}
const rounds = Number(args[args.indexOf('--rounds') + 1]) || 3;
const sha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const image = `hakaton-game:${sha}`;
const run = `hakaton-ka-${randomBytes(3).toString('hex')}`;
const volume = `${run}-data`;
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const BASE_IMAGE = 'node:22.23.5-alpine';
const operatorKey = randomBytes(16).toString('hex');
const eventSecret = randomBytes(32).toString('hex');
// The iPad key of a container's first link (task 10): link ids live in its own database.
function displayKeyOf(container) {
  const id = docker(['exec', container, 'node', '-e',
    "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/events.sqlite',{readOnly:true});console.log(d.prepare('SELECT id FROM tablet_links WHERE revoked_ts IS NULL ORDER BY created_ts LIMIT 1').get().id)"]);
  return createHmac('sha256', eventSecret).update(`display-key:${id}`).digest('hex').slice(0, 32);
}
const CONTRACT = /CONTRACT_VERSION = (\d+)/.exec(readFileSync(new URL('../contract/src/index.ts', import.meta.url), 'utf8'))[1];
const faultPort = port + 1000;
const faultBase = `http://127.0.0.1:${faultPort}`;

const say = (s) => console.log(s);
function startContainer(name, vol, p, extraEnv = []) {
  docker(['volume', 'create', vol]);
  docker(['run', '-d', '--name', name, '--init', '--restart', 'unless-stopped',
    '--read-only', '--tmpfs', '/tmp', '--memory', '256m', '--cpus', '0.5', '--pids-limit', '128',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '-v', `${vol}:/data`, '-p', `127.0.0.1:${p}:8080`,
    '-e', `OPERATOR_KEY=${operatorKey}`, '-e', `EVENT_SECRET=${eventSecret}`, '-e', 'PUBLIC_URL=https://ka.invalid',
    '-e', 'GOOGLE_CLIENT_ID=example-kill-check', '-e', 'GOOGLE_CLIENT_SECRET=example-kill-check', '-e', 'OWNER_EMAIL=owner@gmail.com',
    ...extraEnv.flatMap((e) => ['-e', e]),
    image]);
}
/** A short real run, played by Node's own sim against the server's round. */
async function playRun(at) {
  const playerId = randomUUID();
  const r = await (await fetch(`${at}/api/round?player=${playerId}`)).json();
  const pack = await (await fetch(`${at}${r.packUrl}`)).json();
  const inputs = [];
  for (let k = 0; k < 600; k += 6) inputs.push([k, 1, (k * 37) % 1024]);
  const res = replay({ seed: r.round.seed, simVersion: r.round.simVersion }, { trapsPerPair: pack.pairs.map((x) => x.traps.length) }, r.config.sim, inputs, 600, false);
  const nick = `kill-${playerId.slice(0, 4)}`;
  return { nick, body: { runId: randomUUID(), playerId, nick, round: r.round, steps: 600, inputs, claim: { height: res.height, hash: res.hash } } };
}
const post = (at, body) => fetch(`${at}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function onTablet(at, nick, height, container) {
  const res = await fetch(`${at}/api/tablet`, { headers: { 'X-Display-Key': displayKeyOf(container) } });
  if (!res.ok) return false;
  return (await res.json()).table.some((row) => row.nick === nick && row.height === height);
}
function docker(argv, opts = {}) {
  const r = spawnSync('docker', argv, { encoding: 'utf8', ...opts });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`docker ${argv.join(' ')}\n${r.stderr}`);
  return r.stdout.trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function health(timeoutMs, at = base) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${at}/healthz`);
      if (res.ok) return { body: await res.json(), contract: res.headers.get('x-contract-version') };
    } catch { /* not up yet */ }
    await sleep(250);
  }
  return null;
}

async function build() {
  say(`build ${image} from git archive HEAD`);
  await new Promise((resolve, reject) => {
    const git = spawn('git', ['archive', '--format=tar', 'HEAD']);
    const d = spawn('docker', ['build', '-q', '-f', 'deploy/Dockerfile', '-t', image, '--build-arg', `VERSION=${sha}`, '-'], { stdio: ['pipe', 'ignore', 'inherit'] });
    git.stdout.pipe(d.stdin);
    d.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`docker build exit ${code}`))));
  });
}

const failures = [];
const check = (ok, text) => {
  say(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures.push(text);
};

try {
  await build();
  startContainer(run, volume, port);

  const first = await health(20000);
  check(first !== null, 'the container starts and /healthz answers');
  if (!first) throw new Error(docker(['logs', run], { allowFail: true }));
  check(first.body.commit === sha, `/healthz commit is the build argument (${first.body.commit})`);
  check(first.contract === CONTRACT, `/healthz carries X-Contract-Version ${CONTRACT} (${first.contract})`);
  const page = await fetch(`${base}/`);
  check(page.ok && page.headers.get('cache-control') === 'no-cache', 'the game page is served with Cache-Control: no-cache');

  const sent = await playRun(base);
  const r1 = await post(base, sent.body);
  const j1 = await r1.json();
  check(r1.status === 200 && j1.verify === 'replay' && j1.onTable === true, `a real run is accepted: ${r1.status}, height ${j1.height}, verify ${j1.verify}, onTable ${j1.onTable}`);
  check(await onTablet(base, sent.nick, j1.height, run), 'the run is on the iPad page');

  let before = (await health(5000))?.body.events ?? first.body.events;
  for (let i = 1; i <= rounds; i += 1) {
    const restarts = Number(docker(['inspect', '-f', '{{.RestartCount}}', run]));
    docker(['exec', run, 'pkill', '-KILL', '-x', 'node']);
    await sleep(500);
    const after = await health(30000);
    const restartsAfter = Number(docker(['inspect', '-f', '{{.RestartCount}}', run]));
    check(after !== null && restartsAfter === restarts + 1, `kill -9 #${i}: the container came back by itself (restarts ${restarts} -> ${restartsAfter})`);
    check(after !== null && after.body.events === before + 1, `kill -9 #${i}: all ${before} earlier events are there, plus one server_started (${after?.body.events})`);
    before = after?.body.events ?? before;
    check(after !== null && await onTablet(base, sent.nick, j1.height, run), `kill -9 #${i}: the run is still on the iPad page (criterion 3)`);
  }

  // On the server /srv/hakaton/backups belongs to uid 1000; a fresh volume belongs to root.
  docker(['run', '--rm', '-v', `${volume}-backups:/backups`, BASE_IMAGE, 'chown', '1000:1000', '/backups']);
  const backup = docker(['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp', '--user', 'node',
    '-v', `${volume}:/data`, '-v', `${volume}-backups:/backups`,
    '-v', `${process.cwd()}/deploy/backup:/b:ro`, '-e', 'BACKUP_DIR=/backups',
    BASE_IMAGE, 'node', '/b/backup.js', '--once'], { allowFail: true });
  const copy = docker(['run', '--rm', '-v', `${volume}-backups:/backups`, BASE_IMAGE, 'sh', '-c', 'ls -1 /backups | grep -E "^[0-9]{8}T[0-9]{6}Z$" | tail -1'], { allowFail: true });
  check(copy.length > 0, `backup.js --once made a copy while the game runs (${copy || backup.slice(-200)})`);
  if (copy) {
    const inspect = docker(['run', '--rm', '--network', 'none', '-v', `${volume}-backups:/backups:ro`,
      '-v', `${process.cwd()}/deploy/backup:/b:ro`, '-e', `DATA_DIR=/backups/${copy}`,
      BASE_IMAGE, 'node', '/b/inspect.js'], { allowFail: true });
    say(inspect.split('\n').map((l) => `      ${l}`).join('\n'));
    check(/events\.sqlite/.test(inspect) && !/FAIL|EMPTY/.test(inspect), 'inspect.js reads events.sqlite in the copy');
  }

  const bench = docker(['run', '--rm', '--network', 'none', '--memory', '256m', '--cpus', '0.5', image, 'node', 'server.mjs', '--bench-replay']);
  say(`      ${bench}`);
  check(Number(JSON.parse(bench).maxMs) < 500, 'the longest allowed replay takes under 500 ms with half a CPU');

  // Check P3, controlled: the event is committed, the process dies before the reply.
  startContainer(`${run}-fault`, `${volume}-fault`, faultPort, ['FAULT_EXIT_AFTER_COMMIT=1']);
  check((await health(20000, faultBase)) !== null, 'the container with FAULT_EXIT_AFTER_COMMIT=1 starts');
  const f = await playRun(faultBase);
  let lost = false;
  try { await post(faultBase, f.body); } catch { lost = true; }
  check(lost, 'FAULT_EXIT_AFTER_COMMIT: the first send gets no reply');
  await sleep(500);
  await health(30000, faultBase);
  const again = await post(faultBase, f.body);
  const ja = await again.json();
  check(again.status === 200 && ja.runId === f.body.runId && ja.verify === 'replay', `after the restart the same request gets the stored outcome (${again.status}, verify ${ja.verify})`);
  const third = await (await post(faultBase, f.body)).json();
  check(JSON.stringify(third) === JSON.stringify(ja), 'a third send gets the same answer, word for word');
  const st = await (await fetch(`${faultBase}/api/op/state`, { headers: { Authorization: `Bearer ${operatorKey}` } })).json();
  check(st.stats?.runsTotal === 1, `exactly one accepted run in the event table (runsTotal ${st.stats?.runsTotal})`);
  check(await onTablet(faultBase, f.nick, ja.height, `${run}-fault`), 'that run is on the iPad page');
} catch (err) {
  failures.push(String(err.message || err));
  console.error(err.message || err);
} finally {
  docker(['rm', '-f', run, `${run}-fault`], { allowFail: true });
  docker(['volume', 'rm', '-f', volume, `${volume}-backups`, `${volume}-fault`], { allowFail: true });
}
say(failures.length === 0 ? `K-A: PASS (${image})` : `K-A: FAIL, ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
