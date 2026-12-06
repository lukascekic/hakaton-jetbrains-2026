#!/usr/bin/env node
// Release a lock left behind by a deploy or rollback that died.
//
//   node deploy/unlock.mjs [--i-checked]
//
// It changes no version; it only removes the lock. A lock younger than 15
// minutes may belong to a run that is still working on another laptop, so it
// is released only with --i-checked: you asked the owner, or you know that
// run is dead. Read "node deploy/status.mjs" afterwards: if it says MISMATCH,
// run deploy or rollback to bring the server to a checked version.
import { connect, requireTools, unlock, say } from './release.mjs';

const remote = await connect();
await requireTools(remote);
const info = (await remote.tool('lock-info')).out;
if (info === 'free') {
  say('the lock is free. Nothing to do.');
  process.exit(0);
}
const age = Number(/age_sec=(\d+)/.exec(info)?.[1] || 0);
say(`lock: ${info.replace(/^held /, '')}`);
if (age < 900 && !process.argv.includes('--i-checked')) {
  say(`\nNot released: the lock is ${Math.round(age / 60)} minutes old and its run may still be working.`);
  say('If you asked the owner, or you know that run is dead: node deploy/unlock.mjs --i-checked');
  process.exit(3);
}
await unlock(remote);
say('\nunlocked. No version was changed. Now: node deploy/status.mjs');
process.exit(0);
