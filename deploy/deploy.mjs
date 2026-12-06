#!/usr/bin/env node
// Send the committed version to the server. One command, from the repo:
//
//   node deploy/deploy.mjs
//
// It refuses to run on uncommitted or unpushed work, builds the image on the
// server from "git archive HEAD" (no repo and no key on the server), switches
// to it, and keeps it only if three checks pass. Otherwise it brings back the
// last version that passed, by itself, and says what failed.
//
//   --drill-broken     checkpoint K2: build an image that exits on start, to
//                      see the automatic way back
//   --drill-existing   checkpoint K2: a healthy image with the right version,
//                      while the existing-services check is made to fail
import { spawn } from 'node:child_process';
import { REPO_ROOT, fail, git } from './lib.mjs';
import { config, connect, lock, unlock, getState, verify, describe, restore, say } from './release.mjs';
import { pullBackup } from './pull-backup.mjs';

const drillBroken = process.argv.includes('--drill-broken');
const drillExisting = process.argv.includes('--drill-existing');
if (drillExisting) process.env.HAKATON_FORCE_FAIL = 'existing';

if (git(['status', '--porcelain']) !== '') fail('the working folder has uncommitted changes. Commit first: only committed work is deployed.');
git(['fetch', '--quiet', 'origin']);
if (git(['branch', '-r', '--contains', 'HEAD']) === '') fail('this commit is not on GitHub yet. Push first, so that what runs can be found again.');

// HAKATON_TEST_TAG names the version in the local dry run, and only there.
const sha = (process.env.HAKATON_SSH === 'local' && process.env.HAKATON_TEST_TAG) || git(['rev-parse', '--short', 'HEAD']);
// A drill gets its own tag, so it never replaces the image of the real version.
const tag = drillBroken ? `${sha}-broken` : drillExisting ? `${sha}-drill` : sha;
const remote = await connect();
await lock(remote, `deploy ${tag}`);

let keepLock = false;
let exitCode = 0;
try {
  const reserve = await remote.tool(`reserve ${config.minFreeDiskGb} ${config.minAvailableMemoryMb}`);
  say(reserve.out);
  if (reserve.code !== 0) {
    exitCode = 4;
    throw new Error('the server is below the reserve kept for the existing services. Nothing was changed.');
  }

  // The version to go back to: the last one that passed all checks. On the
  // very first run nothing is recorded yet, so adopt what is running now.
  let current = await getState(remote, 'current');
  if (!current) {
    const running = (await remote.tool('running')).out.split(/\s+/)[0];
    if (running.startsWith(`${config.image}:`)) {
      current = running.slice(config.image.length + 1);
      await remote.tool(`set current ${current}`);
      say(`no recorded version yet; adopting the running one: ${current}`);
    }
  }
  if (current === tag) {
    say(`${tag} is already the current version. Nothing to do.`);
  } else {
    // A copy of the data leaves the server before anything changes.
    const backup = await pullBackup(remote);
    say(backup ? `data copy pulled before the change: ${backup}` : 'no data copy on the server yet; continuing without one');

    say(`building ${config.image}:${tag} on the server from this commit…`);
    const archive = spawn('git', ['archive', '--format=tar', 'HEAD'], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
    const build = await remote.tool(`build ${tag} ${config.dockerfile}${drillBroken ? ' DRILL_BROKEN=1' : ''}`, { from: archive });
    if (build.code !== 0) {
      exitCode = 1;
      throw new Error(`the build failed. Nothing was switched.\n${build.out}`);
    }

    await remote.tool(`log deploy ${tag} from ${current || 'nothing'}`);
    const up = await remote.tool(`up ${tag}`);
    say(up.out);
    const result = up.code === 0 ? await verify(remote, tag) : { ok: false, failed: ['compose up'], seen: {} };

    if (result.ok) {
      if (current) await remote.tool(`set previous ${current}`);
      await remote.tool(`set current ${tag}`);
      await remote.tool(`log current ${tag}`);
      const pruned = (await remote.tool('prune')).out;
      if (pruned) say(pruned);
      say(`\nDEPLOYED ${tag}. Previous: ${current || 'none'}. Way back: node deploy/rollback.mjs`);
    } else {
      exitCode = 1;
      say(`\nNOT ACCEPTED: ${tag} failed ${result.failed.join(', ')}.\n${describe(result, tag)}`);
      if (!current) {
        keepLock = true;
        exitCode = 2;
        say('\nSTOP. There is no earlier version to go back to, and the lock stays held.');
      } else if (!(await restore(remote, current, `${tag} failed ${result.failed.join(', ')}`))) {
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
