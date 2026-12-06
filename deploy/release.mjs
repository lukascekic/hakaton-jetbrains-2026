// Shared steps of deploy and rollback.
//
// The rule both follow: a version becomes "current" only after three checks
// pass: the server runs exactly that image, the public address answers as
// ready (and with that version, where the app reports it), and everything the
// server hosted before us still works. If any check fails, the last version
// that passed all three is brought back and checked the way IT was accepted.
//
// Nothing on the server is changed before the lock is held. Tools that only
// read (status, backups) never write there.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DEPLOY_DIR, loadLocalEnv, openRemote, fail, sleep, tryGet, parseJson } from './lib.mjs';
import { checkExisting } from './check-existing.mjs';

export const IMAGE = 'hakaton-game';
export const env = loadLocalEnv(['HAKATON_SSH', 'HAKATON_HOST']);
export const baseUrl = process.env.HAKATON_BASE_URL || `https://${env.HAKATON_HOST}`;
export const say = (text) => console.log(text);

// The config of the working folder. A deploy uses the config of the commit it
// deploys instead; see deploy.mjs.
export const localConfig = () => JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.config.json'), 'utf8'));
export const specOf = (config) => ({ healthPath: config.healthPath, versionField: config.versionField || null });

// Opens the connection. Changes nothing on the server.
export const connect = () => openRemote(env);

export async function requireTools(remote) {
  const res = await remote.run(`test -f '${remote.dir}/remote.sh' && echo yes || echo no`);
  if (res.out !== 'yes') fail('the server has no deploy tools yet. Run "node deploy/deploy.mjs" once first.');
}

// The lock is taken with plain shell, so it does not depend on any file that
// a deploy ships. mkdir is atomic: the second caller fails.
export async function lock(remote, what) {
  const who = `${os.userInfo().username}@${os.hostname()} ${what} ${new Date().toISOString()}`.replace(/'/g, '');
  const state = `${remote.dir}/state`;
  const res = await remote.run(
    `mkdir -p '${state}' && if mkdir '${state}/lock' 2>/dev/null; then printf '%s\\n' '${who}' > '${state}/lock/owner'; echo locked; ` +
    `else echo "BUSY: $(cat '${state}/lock/owner' 2>/dev/null || echo 'owner unknown')"; exit 3; fi`,
  );
  if (res.code === 3) {
    fail(`another deploy or rollback holds the lock.\n  ${res.out}\n  Nothing was changed. If that run is dead: "node deploy/status.mjs", then "node deploy/unlock.mjs".`, 3);
  }
  if (res.code !== 0) fail(`could not take the lock: ${res.out}`);
}

export const unlock = (remote) => remote.run(`rm -rf '${remote.dir}/state/lock'`);

// Copies our files to the server. Call only while holding the lock. They are
// written in place (cat >), because one of them is mounted as a single file.
export async function ship(remote, files) {
  for (const [name, content] of files) {
    const res = await remote.run(`cat > '${remote.dir}/${name}'`, { input: content });
    if (res.code !== 0) throw new Error(`could not copy ${name} to the server: ${res.out}`);
  }
  const prepared = await remote.tool('prepare-backups');
  if (prepared.code !== 0) throw new Error(`could not prepare the backups folder: ${prepared.out}`);
}

// { current, previous }, both '' on a server that never had a deploy. A state
// file that exists and cannot be read is an error, not a first run.
export async function versions(remote) {
  const res = await remote.tool('versions');
  if (res.code !== 0) throw new Error(`cannot read the accepted versions on the server: ${res.out}`);
  const pick = (name) => (new RegExp(`^${name}=(.*)$`, 'm').exec(res.out)?.[1] || '').trim();
  return { current: pick('current'), previous: pick('previous') };
}

// How a version was checked when it was accepted, or null if never recorded.
export async function recordedSpec(remote, tag) {
  const out = (await remote.tool(`spec ${tag}`)).out;
  const healthPath = /^healthPath=(.+)$/m.exec(out)?.[1];
  if (!healthPath) return null;
  const field = /^versionField=(.*)$/m.exec(out)?.[1] || '-';
  return { healthPath, versionField: field === '-' ? null : field };
}

// Replaces the pair of accepted versions in one step. Returns false if the
// server did not confirm it.
export async function accept(remote, tag, previous, spec) {
  const res = await remote.tool(`accept ${tag} ${previous || '-'} ${spec.healthPath} ${spec.versionField || '-'}`);
  if (res.code !== 0) say(res.out);
  return res.code === 0;
}

// The three checks. Returns { ok, failed: [names], seen: {...} }.
export async function verify(remote, tag, spec, { waitMs = 60000, listText } = {}) {
  const failed = [];
  const seen = { path: spec.healthPath };

  // 1. The server runs exactly this image.
  const running = (await remote.tool('running')).out.split(/\s+/);
  seen.image = running[0];
  seen.container = running[1];
  if (running[0] !== `${IMAGE}:${tag}` || running[1] !== 'running') failed.push('image');

  // 2. The public address answers as ready, with this version if the app reports one.
  // A container that is not running will not become ready; do not wait long.
  const deadline = Date.now() + (failed.includes('image') ? Math.min(waitMs, 8000) : waitMs);
  let ready = false;
  while (Date.now() < deadline) {
    const res = await tryGet(`${baseUrl}${spec.healthPath}`);
    const body = res.status === 200 ? parseJson(res.body) : null;
    seen.health = res.ok ? res.status : res.error;
    if (body && body.ok === true) {
      seen.version = spec.versionField ? body[spec.versionField] : '(not reported by the app)';
      if (!spec.versionField || body[spec.versionField] === tag) { ready = true; break; }
    }
    await sleep(500);
  }
  if (!ready) failed.push('health');

  // 3. Everything that was on the server before us still works.
  const existing = await checkExisting({ listText });
  seen.existing = existing.passed ? 'pass' : 'FAIL';
  // Drill switch for checkpoint K2: pretend this check failed.
  const forced = process.env.HAKATON_FORCE_FAIL === 'existing';
  if (!existing.passed || forced) {
    failed.push('existing');
    if (forced) seen.existing = 'FAIL (forced by HAKATON_FORCE_FAIL, a drill)';
    else say(existing.lines.join('\n'));
  }
  return { ok: failed.length === 0, failed, seen };
}

export function describe(result, expectedTag) {
  return [
    `  expected image ${IMAGE}:${expectedTag}, running`,
    `  seen image     ${result.seen.image}, ${result.seen.container}`,
    `  ${baseUrl}${result.seen.path}: ${result.seen.health}, version ${result.seen.version ?? '-'}`,
    `  existing services: ${result.seen.existing}`,
  ].join('\n');
}

// Bring back the last version that passed all checks, and check it the way it
// was accepted. Returns true when the server is verified on that version.
export async function restore(remote, tag, why, fallbackSpec) {
  say(`\nRestoring ${tag}: ${why}`);
  let spec = await recordedSpec(remote, tag);
  if (!spec) {
    spec = fallbackSpec;
    say(`  note: no record of how ${tag} was checked; using ${spec.healthPath}`);
  }
  const up = await remote.tool(`up ${tag}`);
  if (up.code !== 0) say(up.out);
  const drill = process.env.HAKATON_FORCE_FAIL;
  delete process.env.HAKATON_FORCE_FAIL; // a drill must not also fail the way back
  const result = await verify(remote, tag, spec);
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
