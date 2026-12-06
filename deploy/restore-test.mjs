#!/usr/bin/env node
// Checkpoint K3: prove that a data copy can be read back.
//
//   node deploy/restore-test.mjs [name-of-copy]
//
// On the server the copy (the newest one by default) is mounted read-only
// into a throwaway container with no network, and every file in it is read;
// a SQLite file must pass its integrity check. The live data is not touched.
import { connect, requireTools, say } from './release.mjs';

const remote = await connect();
await requireTools(remote);
const res = await remote.tool(`restore-test ${process.argv[2] || ''}`);
say(res.out);
say(res.code === 0 ? 'restore test: pass' : 'restore test: FAIL');
process.exit(res.code === 0 ? 0 : 1);
