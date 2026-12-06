#!/usr/bin/env node
// Checks that everything the server hosted before us still works.
// Run from the laptop: before the first change, and after every step that
// changes the server.
//
//   node deploy/check-existing.mjs --baseline   first run, saves the reference
//   node deploy/check-existing.mjs              later runs, compared to it
//
// Lines in deploy/existing.txt:   URL  STATUS  WORD  [bust]
//   WORD  must appear in the response body; "-" skips the body check
//   bust  adds a unique query parameter, for pages a cache may answer
// At least one line must reach the application and its database: a cached
// page answers 200 even when the application behind it is broken.
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { DEPLOY_DIR, STATE_DIR, fail, tryGet } from './lib.mjs';

const LIST = path.join(DEPLOY_DIR, 'existing.txt');
const BASELINE = path.join(STATE_DIR, 'existing-baseline.json');
const saveBaseline = process.argv.includes('--baseline');

function readChecks() {
  if (!fs.existsSync(LIST)) fail(`${LIST} does not exist. Copy deploy/existing.txt.example and fill it in.`, 2);
  const checks = [];
  for (const [index, raw] of fs.readFileSync(LIST, 'utf8').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [url, status, word, flag] = line.split(/\s+/);
    if (!/^https:\/\//.test(url || '') || !/^\d{3}$/.test(status || '') || !word || (flag && flag !== 'bust')) {
      fail(`existing.txt line ${index + 1} is not "URL STATUS WORD [bust]"`, 2);
    }
    checks.push({ url, status: Number(status), word, bust: flag === 'bust' });
  }
  // Fail closed: an empty list would "pass" while checking nothing.
  if (checks.length === 0) fail('existing.txt has no checks. The list of existing services is required.', 2);
  return checks;
}

function certificateExpiry(host) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 8000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve({ validTo: cert.valid_to || null, authorized: socket.authorized });
    });
    socket.on('error', (err) => resolve({ validTo: null, authorized: false, error: err.code || err.message }));
    socket.on('timeout', () => { socket.destroy(); resolve({ validTo: null, authorized: false, error: 'timeout' }); });
  });
}

const checks = readChecks();
const results = [];
for (const check of checks) {
  const target = new URL(check.url);
  if (check.bust) target.searchParams.set('_hk', String(Date.now()));
  const res = await tryGet(target.href, { timeoutMs: 15000 });
  const statusOk = res.ok && res.status === check.status;
  const wordOk = check.word === '-' || (res.ok && res.body.includes(check.word));
  results.push({
    url: check.url,
    expected: check.status,
    got: res.ok ? res.status : `error ${res.error}`,
    word: check.word,
    pass: statusOk && wordOk,
    why: !statusOk ? 'status' : !wordOk ? 'word missing' : '',
  });
}

const certificates = {};
for (const host of new Set(checks.map((check) => new URL(check.url).host))) {
  certificates[host] = await certificateExpiry(host);
}

for (const r of results) {
  console.log(`${r.pass ? 'ok  ' : 'FAIL'}  ${r.got}  ${r.url}${r.pass ? '' : `  (expected ${r.expected}, ${r.why})`}`);
}
for (const [host, cert] of Object.entries(certificates)) {
  console.log(`${cert.authorized ? 'ok  ' : 'FAIL'}  certificate ${host} valid to ${cert.validTo || cert.error}`);
}

const snapshot = { at: new Date().toISOString(), results, certificates };
fs.mkdirSync(STATE_DIR, { recursive: true });
fs.writeFileSync(path.join(STATE_DIR, `existing-${snapshot.at.replace(/[:.]/g, '-')}.json`), JSON.stringify(snapshot, null, 2));

let passed = results.every((r) => r.pass) && Object.values(certificates).every((c) => c.authorized);

if (saveBaseline) {
  if (!passed) fail('not saving a baseline: a check already fails before any change. Fix the list or the service first.');
  fs.writeFileSync(BASELINE, JSON.stringify(snapshot, null, 2));
  console.log(`baseline saved: ${results.length} checks`);
} else if (fs.existsSync(BASELINE)) {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const before = new Set(baseline.results.map((r) => r.url));
  for (const url of before) {
    if (!results.some((r) => r.url === url)) {
      console.log(`FAIL  ${url} was in the baseline and is no longer checked`);
      passed = false;
    }
  }
  for (const [host, cert] of Object.entries(certificates)) {
    const old = baseline.certificates[host];
    if (old && old.validTo !== cert.validTo) console.log(`note  certificate for ${host} changed: ${old.validTo} -> ${cert.validTo}`);
  }
  console.log(`compared with baseline from ${baseline.at}`);
} else {
  fail('no baseline yet. Run with --baseline before the first change on the server.', 2);
}

if (!passed) fail('an existing service does not answer as expected. Stop and restore the last change.');
console.log('existing services: all checks pass');
