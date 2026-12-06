#!/usr/bin/env node
// Bring back the previous version. One command, from the repo:
//
//   node deploy/rollback.mjs
//
// Nothing is built: the previous image is still on the server. The data is
// not touched; a rollback changes the code that runs, never what is stored.
// The previous version is checked the way it was checked when it was accepted.
import { fail } from './lib.mjs';
import {
  IMAGE, connect, requireTools, lock, unlock, versions, recordedSpec, accept, verify, describe, restore, specOf, localConfig, say,
} from './release.mjs';

const remote = await connect();
await requireTools(remote);
await lock(remote, 'rollback');

let keepLock = false;
let exitCode = 0;
try {
  const { current, previous } = await versions(remote);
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
  const up = await remote.tool(`up ${previous}`);
  say(up.out);
  const result = up.code === 0 ? await verify(remote, previous, spec) : { ok: false, failed: ['compose up'], seen: {} };
  let problem = result.ok ? '' : `rollback to ${previous} failed ${result.failed.join(', ')}`;
  if (!result.ok) say(`\nNOT ACCEPTED: ${previous} failed ${result.failed.join(', ')}.\n${describe(result, previous)}`);

  if (result.ok && !(await accept(remote, previous, current, spec))) {
    problem = `${previous} passed its checks but the server could not record it`;
    say(`\nNOT ACCEPTED: ${problem}.`);
  }

  if (!problem) {
    await remote.tool(`log current ${previous}`);
    say(`\nROLLED BACK to ${previous}. The version before it (${current || 'none'}) is now "previous".`);
  } else {
    exitCode = 1;
    if (!current || !(await restore(remote, current, problem, specOf(localConfig())))) {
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
