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
// the server). The new version is kept only if three checks pass. Otherwise
// the last version that passed is brought back, and the tool says what failed.
//
// Drills for checkpoint K2. Each uses its own image tag:
//   --drill-broken        an image that exits on start
//   --drill-existing      a healthy image, while the existing-services check is made to fail
//   --drill-health-path   a healthy image that is checked on a path it does not serve,
//                         as when the health path changes between two versions
import { spawn, execFileSync } from 'node:child_process';
import { REPO_ROOT, fail, git } from './lib.mjs';
import {
  IMAGE, connect, lock, unlock, ship, versions, recordedSpec, accept, verify, describe, restore, specOf, say,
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
try {
  await ship(remote, [
    ['remote.sh', fromCommit('remote.sh')],
    ['compose.yml', fromCommit('compose.yml')],
    ['backup.js', fromCommit('backup/backup.js')],
    ['inspect.js', fromCommit('backup/inspect.js')],
  ]);

  const reserve = await remote.tool(`reserve ${config.minFreeDiskGb} ${config.minAvailableMemoryMb}`);
  say(reserve.out);
  if (reserve.code !== 0) {
    exitCode = 4;
    throw new Error('the server is below the reserve kept for the existing services. No version was changed.');
  }

  // The version to go back to: the last one that passed all checks. On a
  // server that never had a deploy, adopt what is running now.
  let { current } = await versions(remote);
  if (!current) {
    const running = (await remote.tool('running')).out.split(/\s+/)[0];
    if (running.startsWith(`${IMAGE}:`)) {
      current = running.slice(IMAGE.length + 1);
      if (!(await accept(remote, current, '', specOf(config)))) throw new Error('could not record the running version. No version was changed.');
      say(`no recorded version yet; adopting the running one: ${current}`);
    }
  } else if (!(await recordedSpec(remote, current))) {
    // Accepted by the first version of these tools, which did not record how.
    await remote.tool(`set-spec ${current} ${config.healthPath} ${config.versionField || '-'}`);
  }

  if (current === tag) {
    say(`${tag} is already the current version. Nothing to do.`);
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
    const up = await remote.tool(`up ${tag}`);
    say(up.out);
    // Dry run only: the tool dies here, as when the ssh connection or the laptop is lost.
    if (local && process.env.HAKATON_TEST_DIE_AFTER_UP) process.kill(process.pid, 'SIGKILL');

    const result = up.code === 0 ? await verify(remote, tag, spec, { listText }) : { ok: false, failed: ['compose up'], seen: {} };
    let problem = result.ok ? '' : `${tag} failed ${result.failed.join(', ')}`;
    if (!result.ok) say(`\nNOT ACCEPTED: ${problem}.\n${describe(result, tag)}`);

    // The new version counts only once the server has recorded it.
    if (result.ok && !(await accept(remote, tag, current, spec))) {
      problem = `${tag} passed its checks but the server could not record it`;
      say(`\nNOT ACCEPTED: ${problem}.`);
    }

    if (!problem) {
      await remote.tool(`log current ${tag}`);
      const pruned = (await remote.tool('prune')).out;
      if (pruned) say(pruned);
      say(`\nDEPLOYED ${tag}. Previous: ${current || 'none'}. Way back: node deploy/rollback.mjs`);
    } else {
      exitCode = 1;
      if (!current) {
        keepLock = true;
        exitCode = 2;
        say('\nSTOP. There is no earlier version to go back to, and the lock stays held.');
      } else if (!(await restore(remote, current, problem, specOf(config)))) {
        keepLock = true;
        exitCode = 2;
      }
    }
  }
} catch (err) {
  say(`\n${err.message}`);
  exitCode = exitCode || 1;
} finally {
  if (!keepLock) await unlock(remote);
}
process.exit(exitCode);
