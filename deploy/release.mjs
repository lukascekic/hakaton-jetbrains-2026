// Shared steps of deploy and rollback.
//
// The rule both follow: a version becomes "current" only after three checks
// pass: the server runs exactly that image, the public address answers as
// ready (and with that version, where the app reports it), and everything the
// server hosted before us still works. If any check fails, the last version
// that passed all three is brought back and checked the same way.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { DEPLOY_DIR, loadLocalEnv, openRemote, fail, sleep, tryGet, parseJson } from './lib.mjs';

export const config = JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.config.json'), 'utf8'));
export const env = loadLocalEnv(['HAKATON_SSH', 'HAKATON_HOST']);
export const baseUrl = process.env.HAKATON_BASE_URL || `https://${env.HAKATON_HOST}`;

export const say = (text) => console.log(text);

export async function connect() {
  const remote = openRemote(env);
  // Ship our own files. They are written in place (cat >), because one of
  // them is mounted into a container as a single file.
  await remote.run(`mkdir -p '${remote.dir}'`);
  for (const [local, name] of [['remote.sh', 'remote.sh'], ['compose.yml', 'compose.yml'], ['backup/backup.js', 'backup.js'], ['backup/inspect.js', 'inspect.js']]) {
    const res = await remote.run(`cat > '${remote.dir}/${name}'`, { input: fs.readFileSync(path.join(DEPLOY_DIR, local)) });
    if (res.code !== 0) fail(`could not copy ${local} to the server: ${res.out}`);
  }
  const prepared = await remote.tool('prepare-backups');
  if (prepared.code !== 0) fail(`could not prepare the backups folder: ${prepared.out}`);
  return remote;
}

export async function lock(remote, what) {
  const who = `${os.userInfo().username}@${os.hostname()} ${what} ${new Date().toISOString()}`;
  const res = await remote.tool(`lock '${who}'`);
  if (res.code === 3) {
    fail(`another deploy or rollback holds the lock.\n  ${res.out}\n  If that run is dead, look at "node deploy/status.mjs", then run "node deploy/rollback.mjs --take-lock".`, 3);
  }
  if (res.code !== 0) fail(`could not take the lock: ${res.out}`);
}

export const unlock = (remote) => remote.tool('unlock');
export const getState = async (remote, name) => (await remote.tool(`get ${name}`)).out;

// The three checks. Returns { ok, failed: [names], seen: {...} }.
export async function verify(remote, tag, { waitMs = 60000 } = {}) {
  const failed = [];
  const seen = {};

  // 1. The server runs exactly this image.
  const running = (await remote.tool('running')).out.split(/\s+/);
  seen.image = running[0];
  seen.container = running[1];
  if (running[0] !== `${config.image}:${tag}` || running[1] !== 'running') failed.push('image');

  // 2. The public address answers as ready, with this version if the app reports one.
  // A container that is not running will not become ready; do not wait long.
  const deadline = Date.now() + (failed.includes('image') ? Math.min(waitMs, 8000) : waitMs);
  let ready = false;
  while (Date.now() < deadline) {
    const res = await tryGet(`${baseUrl}${config.healthPath}`);
    const body = res.status === 200 ? parseJson(res.body) : null;
    seen.health = res.ok ? res.status : res.error;
    if (body && body.ok === true) {
      seen.version = config.versionField ? body[config.versionField] : '(not reported by the app)';
      if (!config.versionField || body[config.versionField] === tag) { ready = true; break; }
    }
    await sleep(500);
  }
  if (!ready) failed.push('health');

  // 3. Everything that was on the server before us still works.
  const existing = spawnSync(process.execPath, [path.join(DEPLOY_DIR, 'check-existing.mjs')], { encoding: 'utf8' });
  seen.existing = existing.status === 0 ? 'pass' : 'FAIL';
  // Drill switch for checkpoint K2: pretend this check failed.
  const forced = process.env.HAKATON_FORCE_FAIL === 'existing';
  if (existing.status !== 0 || forced) {
    failed.push('existing');
    if (forced) seen.existing = 'FAIL (forced by HAKATON_FORCE_FAIL, a drill)';
    else say(existing.stdout.trim());
  }
  return { ok: failed.length === 0, failed, seen };
}

export function describe(result, expectedTag) {
  return [
    `  expected image ${config.image}:${expectedTag}, running`,
    `  seen image     ${result.seen.image}, ${result.seen.container}`,
    `  ${baseUrl}${config.healthPath}: ${result.seen.health}, version ${result.seen.version ?? '-'}`,
    `  existing services: ${result.seen.existing}`,
  ].join('\n');
}

// Bring back the last version that passed all checks. Returns true when the
// server is verified on that version again.
export async function restore(remote, tag, why) {
  say(`\nRestoring ${tag}: ${why}`);
  const up = await remote.tool(`up ${tag}`);
  if (up.code !== 0) say(up.out);
  const drill = process.env.HAKATON_FORCE_FAIL;
  delete process.env.HAKATON_FORCE_FAIL; // a drill must not also fail the way back
  const result = await verify(remote, tag);
  if (drill) process.env.HAKATON_FORCE_FAIL = drill;
  await remote.tool(`log restored ${tag} ok=${result.ok} because ${why.replace(/[^\w .,:-]/g, '')}`);
  if (result.ok) {
    say(`Restored and verified: ${tag}`);
    return true;
  }
  say(`\nSTOP. The server is in an unknown state and the lock stays held.\n${describe(result, tag)}\n  failed: ${result.failed.join(', ')}`);
  say('Look at "node deploy/status.mjs" and deploy/README.md before doing anything else.');
  return false;
}
