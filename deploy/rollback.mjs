#!/usr/bin/env node
// Bring back the previous version. One command, from the repo:
//
//   node deploy/rollback.mjs
//
// Nothing is built: the previous image is still on the server. The data is
// not touched; a rollback changes the code that runs, never what is stored.
//
//   --take-lock   use after a run that died and left the lock behind
import { fail } from './lib.mjs';
import { config, connect, lock, unlock, getState, verify, describe, restore, say } from './release.mjs';

const remote = await connect();
if (process.argv.includes('--take-lock')) {
  say(`taking over the lock: ${(await remote.tool('get lock/owner')).out || 'it was free'}`);
  await unlock(remote);
}
await lock(remote, 'rollback');

let keepLock = false;
let exitCode = 0;
try {
  const current = await getState(remote, 'current');
  const previous = await getState(remote, 'previous');
  if (!previous) throw new Error('no previous version is recorded. Nothing was changed.');
  if ((await remote.tool(`has-image ${previous}`)).out !== 'yes') {
    throw new Error(`the image ${config.image}:${previous} is no longer on the server. Nothing was changed.`);
  }

  say(`going back from ${current || 'unknown'} to ${previous}…`);
  await remote.tool(`log rollback to ${previous} from ${current || 'unknown'}`);
  const up = await remote.tool(`up ${previous}`);
  say(up.out);
  const result = up.code === 0 ? await verify(remote, previous) : { ok: false, failed: ['compose up'], seen: {} };

  if (result.ok) {
    await remote.tool(`set current ${previous}`);
    if (current) await remote.tool(`set previous ${current}`);
    await remote.tool(`log current ${previous}`);
    say(`\nROLLED BACK to ${previous}. The version before it (${current || 'none'}) is now "previous".`);
  } else {
    exitCode = 1;
    say(`\nNOT ACCEPTED: ${previous} failed ${result.failed.join(', ')}.\n${describe(result, previous)}`);
    if (!current || !(await restore(remote, current, `rollback to ${previous} failed`))) {
      keepLock = true;
      exitCode = 2;
    }
  }
} catch (err) {
  say(`\n${err.message}`);
  exitCode = exitCode || 1;
} finally {
  if (!keepLock) await unlock(remote);
}
if (exitCode === 2) fail('the lock stays held; see deploy/README.md.', 2);
process.exit(exitCode);
