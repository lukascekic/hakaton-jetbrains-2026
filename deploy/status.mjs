#!/usr/bin/env node
// What runs, what would come back on a rollback, whether a deploy is in
// progress, how old the newest data copy is, and who is on our network.
// It only reads.
//
//   node deploy/status.mjs
import { connect, requireTools, versions, recordedSpec, specOf, localConfig, baseUrl, say } from './release.mjs';
import { tryGet } from './lib.mjs';

const remote = await connect();
await requireTools(remote);
say((await remote.tool('status')).out);
const { current } = await versions(remote).catch(() => ({ current: '' }));
const spec = (current && await recordedSpec(remote, current)) || specOf(localConfig());
const health = await tryGet(`${baseUrl}${spec.healthPath}`);
say(`public:    ${baseUrl}${spec.healthPath} -> ${health.ok ? health.status : health.error} ${health.body.slice(0, 160)}`);
process.exit(0);
