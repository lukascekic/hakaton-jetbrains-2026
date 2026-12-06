#!/usr/bin/env node
// Bring back the previous version. One command, from the repo:
//
//   node deploy/rollback.mjs
//
// Nothing is built: the previous image is still on the server. The data is
// not touched; a rollback changes the code that runs, never what is stored.
// The previous version is checked the way it was checked when it was accepted.
// Every way out ends on a checked, recorded version, or keeps the lock held.
import {
  IMAGE, connect, requireTools, lock, unlock, versions, recordedSpec, accept, unknownRecord, verify, describe, restore, specOf, localConfig, say,
} from './release.mjs';

const remote = await connect();
await requireTools(remote);
await lock(remote, 'rollback');

let keepLock = false;
let exitCode = 0;
let switched = false;
let current = '';

async function goBack(why) {
  let back = false;
  try {
    back = Boolean(current) && await restore(remote, current, why, specOf(localConfig()));
  } catch (err) {
    say(`the way back failed too: ${err.message}`);
  }
  if (!back) {
    keepLock = true;
    exitCode = 2;
  }
  return back;
}

try {
  const recorded = await versions(remote);
  current = recorded.current;
  const { previous } = recorded;
  if (!previous) throw new Error('no previous version is recorded. Nothing was changed.');
  if ((await remote.tool(`has-image ${previous}`)).out !== 'yes') {
    throw new Error(`the image ${IMAGE}:${previous} is no longer on the server. Nothing was changed.`);
  }
  let spec = await recordedSpec(remote, previous);
  if (!spec) {
    spec = specOf(localConfig());
    say(`note: no record of how ${previous} was checked; using ${spec.healthPath}`);
  }

  say(`going back from ${current || 'unknown'} to ${previous}…`);
  await remote.tool(`log rollback to ${previous} from ${current || 'unknown'}`);
  switched = true;
  const up = await remote.tool(`up ${previous}`);
  say(up.out);
  const result = up.code === 0 ? await verify(remote, previous, spec) : { ok: false, failed: ['compose up'], seen: {} };

  if (!result.ok) {
    exitCode = 1;
    say(`\nNOT ACCEPTED: ${previous} failed ${result.failed.join(', ')}.\n${describe(result, previous)}`);
    await goBack(`rollback to ${previous} failed ${result.failed.join(', ')}`);
  } else {
    const outcome = await accept(remote, previous, current, spec);
    if (outcome === 'accepted') {
      await remote.tool(`log current ${previous}`);
      say(`\nROLLED BACK to ${previous}. The version before it (${current || 'none'}) is now "previous".`);
    } else if (outcome === 'not-accepted') {
      exitCode = 1;
      say(`\nNOT ACCEPTED: ${previous} passed its checks but the server could not record it.`);
      await goBack(`${previous} passed its checks but the server could not record it`);
    } else {
      keepLock = true;
      exitCode = 2;
      say(unknownRecord(previous).replace('the same deploy again', 'node deploy/deploy.mjs'));
    }
  }
} catch (err) {
  say(`\n${err.message}`);
  exitCode = exitCode || 1;
  if (switched && !keepLock) await goBack(`the rollback stopped with an error: ${err.message.split('\n')[0]}`);
} finally {
  if (!keepLock) await unlock(remote);
}
if (keepLock) say('\nThe lock stays held. See "node deploy/status.mjs" and deploy/README.md.');
process.exit(exitCode);
