#!/usr/bin/env node
// What runs, what would come back on a rollback, whether a deploy is in
// progress, how old the newest data copy is, and who is on our network.
//
//   node deploy/status.mjs
import { connect, baseUrl, config, say } from './release.mjs';
import { tryGet } from './lib.mjs';

const remote = await connect();
say((await remote.tool('status')).out);
const health = await tryGet(`${baseUrl}${config.healthPath}`);
say(`public:    ${baseUrl}${config.healthPath} -> ${health.ok ? health.status : health.error} ${health.body.slice(0, 160)}`);
process.exit(0);
