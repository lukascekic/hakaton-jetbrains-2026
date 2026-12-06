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
// The public mode (ssh, no fault switches) and the round submission come in
// phase 2, once POST /api/run exists.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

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

const say = (s) => console.log(s);
function docker(argv, opts = {}) {
  const r = spawnSync('docker', argv, { encoding: 'utf8', ...opts });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`docker ${argv.join(' ')}\n${r.stderr}`);
  return r.stdout.trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function health(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${base}/healthz`);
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
  docker(['volume', 'create', volume]);
  docker(['run', '-d', '--name', run, '--init', '--restart', 'unless-stopped',
    '--read-only', '--tmpfs', '/tmp', '--memory', '256m', '--cpus', '0.5', '--pids-limit', '128',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '-v', `${volume}:/data`, '-p', `127.0.0.1:${port}:8080`,
    '-e', `OPERATOR_KEY=${randomBytes(16).toString('hex')}`,
    '-e', `EVENT_SECRET=${randomBytes(32).toString('hex')}`,
    '-e', 'PUBLIC_URL=https://ka.invalid',
    image]);

  const first = await health(20000);
  check(first !== null, 'the container starts and /healthz answers');
  if (!first) throw new Error(docker(['logs', run], { allowFail: true }));
  check(first.body.commit === sha, `/healthz commit is the build argument (${first.body.commit})`);
  check(first.contract === '2', `/healthz carries X-Contract-Version 2 (${first.contract})`);
  const page = await fetch(`${base}/`);
  check(page.ok && page.headers.get('cache-control') === 'no-cache', 'the game page is served with Cache-Control: no-cache');

  let before = first.body.events;
  for (let i = 1; i <= rounds; i += 1) {
    const restarts = Number(docker(['inspect', '-f', '{{.RestartCount}}', run]));
    docker(['exec', run, 'pkill', '-KILL', '-x', 'node']);
    await sleep(500);
    const after = await health(30000);
    const restartsAfter = Number(docker(['inspect', '-f', '{{.RestartCount}}', run]));
    check(after !== null && restartsAfter === restarts + 1, `kill -9 #${i}: the container came back by itself (restarts ${restarts} -> ${restartsAfter})`);
    check(after !== null && after.body.events === before + 1, `kill -9 #${i}: all ${before} earlier events are there, plus one server_started (${after?.body.events})`);
    before = after?.body.events ?? before;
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
} catch (err) {
  failures.push(String(err.message || err));
  console.error(err.message || err);
} finally {
  docker(['rm', '-f', run], { allowFail: true });
  docker(['volume', 'rm', '-f', volume, `${volume}-backups`], { allowFail: true });
}
say(failures.length === 0 ? `K-A: PASS (${image})` : `K-A: FAIL, ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
