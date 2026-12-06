#!/usr/bin/env node
// Send the committed version to the server. One command, from the repo:
//
//   node deploy/deploy.mjs
//
// It refuses to run on uncommitted or unpushed work. It fixes ONE commit at
// the start and takes everything from it: the source that is built, the
// compose file, the server-side script and the settings. A branch change in
// the working folder during the run changes nothing.
//
// The image is built on the server from "git archive" (no repo and no key on
// the server). The new version is kept only if three checks pass and the
// server records it. Otherwise the last version that passed is brought back,
// and the tool says what failed.
//
// From the moment the container is switched, the server may run a version
// that is not accepted. Every way out of that state either ends on a checked,
// recorded version or keeps the lock held and says so. Running the same
// deploy again after such a stop finishes the job.
//
// Drills for checkpoint K2. Each uses its own image tag:
//   --drill-broken        an image that exits on start
//   --drill-existing      a healthy image, while the existing-services check is made to fail
//   --drill-health-path   a healthy image that is checked on a path it does not serve,
//                         as when the health path changes between two versions
import { spawn, execFileSync } from 'node:child_process';
import { REPO_ROOT, fail, git } from './lib.mjs';
import {
  IMAGE, connect, lock, unlock, ship, versions, recordedSpec, accept, unknownRecord, verify, describe, restore, specOf, say,
} from './release.mjs';
import { pullBackup } from './pull-backup.mjs';

const has = (flag) => process.argv.includes(flag);
const drillBroken = has('--drill-broken');
const drillExisting = has('--drill-existing');
const drillPath = has('--drill-health-path');
if (drillExisting) process.env.HAKATON_FORCE_FAIL = 'existing';
const local = process.env.HAKATON_SSH === 'local';

if (git(['status', '--porcelain']) !== '') fail('the working folder has uncommitted changes. Commit first: only committed work is deployed.');
// One commit, fixed now. Everything below reads from it, not from the folder.
const commit = git(['rev-parse', 'HEAD']);
git(['fetch', '--quiet', 'origin']);
if (git(['branch', '-r', '--contains', commit]) === '') fail('this commit is not on GitHub yet. Push first, so that what runs can be found again.');
const fromCommit = (file) => execFileSync('git', ['show', `${commit}:deploy/${file}`], { cwd: REPO_ROOT, maxBuffer: 1 << 26 });

const config = JSON.parse(fromCommit('deploy.config.json').toString('utf8'));
const listText = fromCommit('existing.txt').toString('utf8');
// HAKATON_TEST_TAG names the version in the local dry run, and only there.
const base = (local && process.env.HAKATON_TEST_TAG) || commit.slice(0, 7);
// A drill gets its own tag, so it never replaces the image of the real version.
const tag = drillBroken ? `${base}-broken` : drillExisting ? `${base}-drill` : drillPath ? `${base}-path` : base;
const spec = drillPath ? { healthPath: '/no-such-health-path', versionField: null } : specOf(config);

const remote = await connect();
await lock(remote, `deploy ${tag}`); // nothing on the server is changed before this line

let keepLock = false;
let exitCode = 0;
let switched = false; // true from the first container switch on
let current = '';

// Go back to the accepted version; if that fails or cannot be tried, keep the lock.
async function goBack(why) {
  let back = false;
  try {
    back = Boolean(current) && await restore(remote, current, why, specOf(config));
  } catch (err) {
    say(`the way back failed too: ${err.message}`);
  }
  if (!back) {
    keepLock = true;
    exitCode = 2;
    if (!current) say('\nSTOP. There is no earlier version to go back to.');
  }
  return back;
}

try {
  await ship(remote, [
    ['remote.sh', fromCommit('remote.sh')],
    ['compose.yml', fromCommit('compose.yml')],
    ['tools/backup.js', fromCommit('backup/backup.js')],
    ['tools/inspect.js', fromCommit('backup/inspect.js')],
  ]);

  const reserve = await remote.tool(`reserve ${config.minFreeDiskGb} ${config.minAvailableMemoryMb}`);
  say(reserve.out);
  if (reserve.code !== 0) {
    exitCode = 4;
    throw new Error('the server is below the reserve kept for the existing services. No version was changed.');
  }

  // The version to go back to: the last one that passed all checks. On a
  // server that never had a deploy, adopt what is running now.
  ({ current } = await versions(remote));
  if (!current) {
    const running = (await remote.tool('running')).out.split(/\s+/)[0];
    if (running.startsWith(`${IMAGE}:`)) {
      const adopted = running.slice(IMAGE.length + 1);
      if ((await accept(remote, adopted, '', specOf(config))) !== 'accepted') {
        throw new Error('could not record the running version. No version was changed.');
      }
      current = adopted;
      say(`no recorded version yet; adopting the running one: ${current}`);
    }
  } else if (!(await recordedSpec(remote, current))) {
    // Accepted by the first version of these tools, which did not record how.
    await remote.tool(`set-spec ${current} ${config.healthPath} ${config.versionField || '-'}`);
  }

  if (current === tag) {
    // The accepted version is asked for again. Do not trust the record alone:
    // after an interrupted run the server may serve something else.
    // Until the checks say otherwise the server may run something else, so any
    // error from here on ends with the way back or a held lock.
    switched = true;
    const accepted = (await recordedSpec(remote, current)) || specOf(config);
    const now = await verify(remote, current, accepted, { waitMs: 10000, listText });
    if (now.ok) {
      say(`${tag} is already the current version and passes its checks. Nothing to do.`);
    } else {
      say(`${tag} is the accepted version, but the server does not pass its checks with it:\n${describe(now, tag)}`);
      if (await goBack('the server did not run the accepted version')) say(`\nRECONCILED: the server runs ${tag} again and passes its checks.`);
    }
  } else {
    // A copy of the data leaves the server before anything changes.
    const backup = await pullBackup(remote);
    say(backup ? `data copy pulled before the change: ${backup}` : 'no data copy on the server yet; continuing without one');

    say(`building ${IMAGE}:${tag} on the server from commit ${commit.slice(0, 7)}…`);
    const archive = spawn('git', ['archive', '--format=tar', commit], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
    const build = await remote.tool(`build ${tag} ${config.dockerfile}${drillBroken ? ' DRILL_BROKEN=1' : ''}`, { from: archive });
    if (build.code !== 0) {
      exitCode = 1;
      throw new Error(`the build failed. No version was changed.\n${build.out}`);
    }

    await remote.tool(`log deploy ${tag} from ${current || 'nothing'}`);
    switched = true;
    const up = await remote.tool(`up ${tag}`);
    say(up.out);
    // Dry run only: the tool dies here, as when the laptop or the connection is
    // lost, or it meets an unexpected error.
    if (local && process.env.HAKATON_TEST_DIE_AFTER_UP) process.kill(process.pid, 'SIGKILL');
    if (local && process.env.HAKATON_TEST_THROW_AFTER_UP) throw new Error('an unexpected error, made by the dry run');

    const result = up.code === 0 ? await verify(remote, tag, spec, { listText }) : { ok: false, failed: ['compose up'], seen: {} };
    if (!result.ok) {
      exitCode = 1;
      say(`\nNOT ACCEPTED: ${tag} failed ${result.failed.join(', ')}.\n${describe(result, tag)}`);
      await goBack(`${tag} failed ${result.failed.join(', ')}`);
    } else {
      // The new version counts only once the server has recorded it.
      const recorded = await accept(remote, tag, current, spec);
      if (recorded === 'accepted') {
        await remote.tool(`log current ${tag}`);
        const pruned = (await remote.tool('prune')).out;
        if (pruned) say(pruned);
        say(`\nDEPLOYED ${tag}. Previous: ${current || 'none'}. Way back: node deploy/rollback.mjs`);
      } else if (recorded === 'not-accepted') {
        exitCode = 1;
        say(`\nNOT ACCEPTED: ${tag} passed its checks but the server could not record it.`);
        await goBack(`${tag} passed its checks but the server could not record it`);
      } else {
        keepLock = true;
        exitCode = 2;
        say(unknownRecord(tag));
      }
    }
  }
} catch (err) {
  say(`\n${err.message}`);
  exitCode = exitCode || 1;
  // After the switch an error leaves the server on a version nobody checked.
  if (switched && !keepLock) await goBack(`the deploy stopped with an error: ${err.message.split('\n')[0]}`);
} finally {
  if (!keepLock) await unlock(remote);
}
if (keepLock) say('\nThe lock stays held. See "node deploy/status.mjs" and deploy/README.md.');
process.exit(exitCode);
