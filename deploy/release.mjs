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
import crypto from 'node:crypto';
import { DEPLOY_DIR, loadLocalEnv, openRemote, fail, sleep, tryGet, parseJson } from './lib.mjs';
import { checkExisting } from './check-existing.mjs';

export const IMAGE = 'hakaton-game';
export const env = loadLocalEnv(['HAKATON_SSH', 'HAKATON_HOST']);
export const baseUrl = process.env.HAKATON_BASE_URL || `https://${env.HAKATON_HOST}`;
export const say = (text) => console.log(text);
const local = env.HAKATON_SSH === 'local';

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
    fail(`another deploy or rollback holds the lock.\n  ${res.out}\n  Nothing was changed. If you know that run has stopped: "node deploy/status.mjs", then "node deploy/unlock.mjs --i-checked".`, 3);
  }
  if (res.code !== 0) fail(`could not take the lock: ${res.out}`);
}

export const unlock = (remote) => remote.run(`rm -rf '${remote.dir}/state/lock'`);

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

// Copies our files to the server. Call only while holding the lock.
// Each file is first sent next to its live copy as <name>.new and checked by
// SHA-256; only when all of them arrived whole are they put in place, each by
// one rename. A rename cannot leave half a file: whatever stops the run, every
// file in use is either the complete old one or the complete new one. No file
// is mounted into a container on its own (only folders are), so a rename is
// seen by the containers. Status, rollback and the next deploy keep working.
export async function ship(remote, files) {
  const dir = remote.dir;
  const folders = [...new Set(files.map(([name]) => path.posix.dirname(name)).filter((d) => d !== '.'))];
  if (folders.length) await remote.run(folders.map((d) => `mkdir -p '${dir}/${d}'`).join(' && '));
  const cleanup = () => remote.run(files.map(([name]) => `rm -f '${dir}/${name}.new'`).join('; '));
  for (const [name, content] of files) {
    // Dry run only: send half of one file, as when the connection drops.
    const body = local && process.env.HAKATON_TEST_SHIP_TRUNCATE === name ? content.subarray(0, Math.floor(content.length / 2)) : content;
    const res = await remote.run(`cat > '${dir}/${name}.new'`, { input: body });
    if (res.code !== 0) {
      await cleanup();
      throw new Error(`could not send ${name} to the server: ${res.out}`);
    }
  }
  const sums = await remote.run(files.map(([name]) => `(sha256sum '${dir}/${name}.new' 2>/dev/null || shasum -a 256 '${dir}/${name}.new') | cut -d' ' -f1`).join('; '));
  const got = sums.out.split(/\s+/);
  const broken = files.filter(([, content], i) => got[i] !== sha256(content)).map(([name]) => name);
  if (sums.code !== 0 || broken.length) {
    await cleanup();
    throw new Error(`${broken.join(', ') || 'the files'} did not arrive intact. The files in use on the server were not touched. Nothing was changed.`);
  }
  const renames = files.map(([name]) => `mv '${dir}/${name}.new' '${dir}/${name}'`);
  // Dry run only: stop after the first rename, as when the connection drops there.
  if (local && process.env.HAKATON_TEST_FAIL_INSTALL_AFTER_FIRST) renames.splice(1, 0, 'exit 7');
  const installed = await remote.run(renames.join(' && '));
  if (installed.code !== 0) {
    await cleanup();
    throw new Error(`could not put all new files in place (${installed.out || `exit ${installed.code}`}). Each file in use is complete, old or new; no version was changed. Run the deploy again.`);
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

// Records tag as the accepted version, with previous as the way back.
// Returns 'accepted', 'not-accepted' (the server still records the old
// version), or 'unknown'. When the server's answer does not arrive, the
// record is read again: the write may have happened anyway.
export async function accept(remote, tag, previous, spec) {
  const res = await remote.tool(`accept ${tag} ${previous || '-'} ${spec.healthPath} ${spec.versionField || '-'}`);
  if (res.code === 0 && res.out.includes(`accepted ${tag}`)) return 'accepted';
  say(`  the server did not confirm the record of ${tag}${res.out ? ` (${res.out})` : ''}; reading what it recorded…`);
  try {
    // Dry run only: the second read fails too, as when the connection is gone.
    if (local && process.env.HAKATON_TEST_REREAD_FAIL) throw new Error('read made to fail by the dry run');
    const now = await versions(remote);
    if (now.current === tag) {
      say(`  it did record ${tag}.`);
      return 'accepted';
    }
    if (now.current === (previous || '')) return 'not-accepted';
  } catch {
    // fall through
  }
  return 'unknown';
}

// What to say when it is not known whether a version was recorded. The lock
// stays held; the next deploy finds out and finishes the job either way.
export function unknownRecord(tag) {
  return `\nSTOP. ${tag} passed its checks, but it is not known whether the server recorded it. The lock stays held.\n` +
    '  Next: node deploy/status.mjs, then node deploy/unlock.mjs --i-checked, then the same deploy again.\n' +
    '  It finds out what was recorded and brings the server to a checked version either way.';
}

let checkThrownOnce = false;

// The three checks. Returns { ok, failed: [names], seen: {...} }. Never throws.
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

  // 3. Everything that was on the server before us still works. A check that
  // stops with an error is a failed check: verify itself never throws.
  let existing;
  try {
    // Dry run only: the first check of this run stops with an error.
    if (local && process.env.HAKATON_TEST_THROW_IN_CHECK_ONCE && !checkThrownOnce) {
      checkThrownOnce = true;
      throw new Error('the check was made to stop by the dry run');
    }
    existing = await checkExisting({ listText });
  } catch (err) {
    existing = { passed: false, lines: [`FAIL: the check of the existing services stopped with an error: ${err.message}`] };
  }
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
