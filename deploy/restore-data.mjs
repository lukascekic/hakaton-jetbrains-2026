#!/usr/bin/env node
// Replace the live data with one data copy. Only when the live data is lost
// or wrong; a rollback of the version never needs this.
//
//   node deploy/restore-data.mjs <name-of-copy> --replace-live-data
//
// Under the deploy lock, on the server: the copy is first proven readable;
// the game is stopped; the live data is saved to backups/pre-restore-<time>;
// the copy is put in its place; the game is started. Each step runs only if
// the one before it succeeded. If a step fails the game stays stopped, the
// lock stays held, and the data from before is in backups/pre-restore-<time>.
import { fail } from './lib.mjs';
import { connect, requireTools, lock, unlock, versions, recordedSpec, verify, describe, specOf, localConfig, say } from './release.mjs';

const name = process.argv[2];
if (!/^\d{8}T\d{6}Z$/.test(name || '') || !process.argv.includes('--replace-live-data')) {
  fail('usage: node deploy/restore-data.mjs <name-of-copy> --replace-live-data\n  Names of copies: node deploy/status.mjs, or ls /srv/hakaton/backups on the server.');
}
const remote = await connect();
await requireTools(remote);
await lock(remote, `restore-data ${name}`);

const res = await remote.tool(`restore-data ${name}`);
say(res.out);
if (res.code !== 0) {
  fail('the restore did not finish. The lock stays held. If the output above says the game was stopped, it is still stopped,\n  and the data from before is in backups/pre-restore-<time> on the server. See deploy/README.md.', 2);
}
const { current } = await versions(remote);
const spec = (await recordedSpec(remote, current)) || specOf(localConfig());
const result = await verify(remote, current, spec);
if (!result.ok) {
  say(`\nThe data was replaced, but the game does not pass its checks. The lock stays held.\n${describe(result, current)}\n  failed: ${result.failed.join(', ')}`);
  process.exit(2);
}
await remote.tool(`log restored data from ${name}`);
await unlock(remote);
say(`\nDATA RESTORED from ${name}; ${current} runs and passes its checks.`);
process.exit(0);
