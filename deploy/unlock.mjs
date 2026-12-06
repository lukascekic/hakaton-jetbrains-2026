#!/usr/bin/env node
// Release a lock left behind by a deploy or rollback that stopped.
//
//   node deploy/unlock.mjs --i-checked
//
// It changes no version; it only removes the lock. The age of a lock does
// not prove that its run has stopped, so it is never released without
// --i-checked: you saw that run end on your laptop, or you asked whoever
// started it. Afterwards read "node deploy/status.mjs": if it says MISMATCH,
// run the deploy again; it brings the server to a checked version.
import { connect, requireTools, unlock, say } from './release.mjs';

const remote = await connect();
await requireTools(remote);
const info = (await remote.tool('lock-info')).out;
if (info === 'free') {
  say('the lock is free. Nothing to do.');
  process.exit(0);
}
const age = Number(/age_sec=(\d+)/.exec(info)?.[1] || 0);
say(`lock: ${info.replace(/^held /, '')} (${Math.round(age / 60)} minutes old)`);
if (!process.argv.includes('--i-checked')) {
  say('\nNot released. Release it only when you know its run has stopped: you saw it end, or you asked whoever started it.');
  say('Then: node deploy/unlock.mjs --i-checked');
  process.exit(3);
}
await unlock(remote);
say('\nunlocked. No version was changed. Now: node deploy/status.mjs');
process.exit(0);
