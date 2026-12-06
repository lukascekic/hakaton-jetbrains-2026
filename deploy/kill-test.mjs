#!/usr/bin/env node
// Acceptance criterion 2: the process gets kill -9, comes back by itself in
// under 5 s, and the number written from the phone is still there.
//
//   node deploy/kill-test.mjs [--runs 5]
//
// One clock, on this laptop: from the moment before the kill is sent until
// the first HTTPS answer from a NEW process instance that returns the SAME
// number. The kill travels over an ssh connection that is already open; that
// trip is inside the measurement, so the real recovery is a little faster
// than the number printed.
//
// The kill goes to the app process inside the container, not to PID 1 and not
// through "docker kill": Docker treats that as a manual stop and would not
// restart the container.
import { spawn, spawnSync } from 'node:child_process';
import { loadLocalEnv, fail, sleep, tryGet, parseJson } from './lib.mjs';

const LIMIT_MS = 5000;
const POLL_MS = 100;
const GIVE_UP_MS = 30000;
// Docker doubles its restart delay unless the container stayed up for 10 s.
const PAUSE_BETWEEN_RUNS_MS = 12000;

// For a local dry run of this script only: HAKATON_BASE_URL replaces the public
// address and HAKATON_KILL_LOCAL is a shell command that replaces the ssh kill.
const LOCAL_KILL = process.env.HAKATON_KILL_LOCAL || '';
const env = LOCAL_KILL ? loadLocalEnv() : loadLocalEnv(['HAKATON_SSH', 'HAKATON_HOST']);
const runsArg = process.argv.indexOf('--runs');
const RUNS = runsArg > 0 ? Number(process.argv[runsArg + 1]) : 5;
const base = process.env.HAKATON_BASE_URL || `https://${env.HAKATON_HOST}`;

// One ssh connection for the whole test, opened before anything is measured.
// A key passphrase is asked for once, here; neither typing it nor the ssh
// handshake ends up inside the measured time.
const SSH_OPTIONS = LOCAL_KILL ? [] : [
  '-o', 'ControlMaster=auto',
  '-o', `ControlPath=/tmp/hakaton-kill-${process.pid}.sock`,
  '-o', 'ControlPersist=180',
];

function openSsh() {
  if (LOCAL_KILL) return;
  const probe = spawnSync('ssh', [...SSH_OPTIONS, env.HAKATON_SSH, 'docker inspect --format {{.State.Status}} hakaton-game'], {
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  const status = (probe.stdout || '').toString().trim();
  if (probe.status !== 0 || status !== 'running') fail(`ssh to ${env.HAKATON_SSH} did not find a running hakaton-game container (got "${status}").`);
  process.on('exit', () => spawnSync('ssh', [...SSH_OPTIONS, '-O', 'exit', env.HAKATON_SSH], { stdio: 'ignore' }));
}

async function readState() {
  const [health, number] = await Promise.all([tryGet(`${base}/health`), tryGet(`${base}/number`)]);
  if (health.status !== 200 || number.status !== 200) return null;
  const h = parseJson(health.body);
  const n = parseJson(number.body);
  if (!h || !n) return null;
  return { instance: h.instance, version: h.version, value: n.value, servedBy: n.instance };
}

function sendKill() {
  return new Promise((resolve) => {
    const child = LOCAL_KILL
      ? spawn('sh', ['-c', LOCAL_KILL], { stdio: ['ignore', 'ignore', 'pipe'] })
      : spawn('ssh', [...SSH_OPTIONS, env.HAKATON_SSH, `docker exec hakaton-game sh -c 'kill -9 $(pidof node)'`], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stderr: stderr.trim(), at: performance.now() }));
  });
}

openSsh();
const before = await readState();
if (!before) fail(`${base} does not answer on /health and /number.`);
if (before.value === null) fail('no number is written yet. Write one from the phone first, then run this again.');
console.log(`version ${before.version}, number ${before.value} (written from the phone), ${RUNS} runs, limit ${LIMIT_MS} ms`);

const results = [];
for (let run = 1; run <= RUNS; run++) {
  const start = await readState();
  if (!start) fail(`run ${run}: service did not answer before the kill.`);
  if (start.value !== before.value) fail(`run ${run}: the number changed from ${before.value} to ${start.value} without a write from this test.`);

  const t0 = performance.now();
  const killed = sendKill();
  let recoveredAt = null;
  let killInfo = null;
  killed.then((info) => { killInfo = info; });

  while (performance.now() - t0 < GIVE_UP_MS) {
    const now = await readState();
    // Recovered = a different process instance serves the same number.
    if (now && now.instance !== start.instance && now.servedBy === now.instance && now.value === before.value) {
      recoveredAt = performance.now();
      break;
    }
    if (now && now.instance !== start.instance && now.value !== before.value) {
      fail(`run ${run}: the new process returned ${now.value}, expected ${before.value}. The number did not survive.`);
    }
    await sleep(POLL_MS);
  }
  killInfo = killInfo || await killed;
  if (killInfo.code !== 0) fail(`run ${run}: the kill command failed over ssh (exit ${killInfo.code}): ${killInfo.stderr}`);
  if (recoveredAt === null) fail(`run ${run}: no recovery within ${GIVE_UP_MS} ms.`);

  const total = Math.round(recoveredAt - t0);
  const afterKillReturned = Math.round(recoveredAt - killInfo.at);
  results.push(total);
  console.log(`run ${run}: ${total} ms from sending the kill (${afterKillReturned} ms after ssh returned) ${total < LIMIT_MS ? 'ok' : 'TOO SLOW'}`);
  if (run < RUNS) await sleep(PAUSE_BETWEEN_RUNS_MS);
}

const worst = Math.max(...results);
console.log(`worst ${worst} ms, all runs: ${results.join(', ')} ms`);
if (worst >= LIMIT_MS) fail(`recovery took ${worst} ms, the limit is ${LIMIT_MS} ms.`);
console.log(`kill test: pass, ${RUNS} of ${RUNS} under ${LIMIT_MS} ms, number ${before.value} intact`);
