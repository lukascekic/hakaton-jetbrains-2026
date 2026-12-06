#!/usr/bin/env node
// Checks that everything the server hosted before us still works.
// Run from the laptop: before the first change, and after every step that
// changes the server.
//
//   node deploy/check-existing.mjs --baseline   save the reference, deliberately
//   node deploy/check-existing.mjs              later runs, compared to it
//
// Lines in deploy/existing.txt:   URL  STATUS  WORD  [bust]
//   WORD  must appear in the response body; "-" skips the body check
//   bust  adds a unique query parameter, for pages a cache may answer
// At least one line must reach the application and its database: a cached
// page answers 200 even when the application behind it is broken.
//
// Once a baseline exists, the baseline is the list: later runs check exactly
// the addresses and expectations saved in it. If existing.txt no longer says
// the same, the run fails, so nobody weakens a check without saying so.
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { DEPLOY_DIR, STATE_DIR, tryGet } from './lib.mjs';

const LIST = path.join(DEPLOY_DIR, 'existing.txt');
const BASELINE = path.join(STATE_DIR, 'existing-baseline.json');

class CheckError extends Error {}

function parseList(text) {
  const checks = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [url, status, word, flag] = line.split(/\s+/);
    if (!/^https:\/\//.test(url || '') || !/^\d{3}$/.test(status || '') || !word || (flag && flag !== 'bust')) {
      throw new CheckError(`existing.txt line ${index + 1} is not "URL STATUS WORD [bust]"`);
    }
    checks.push({ url, status: Number(status), word, bust: flag === 'bust' });
  }
  // Fail closed: an empty list would "pass" while checking nothing.
  if (checks.length === 0) throw new CheckError('existing.txt has no checks. The list of existing services is required.');
  return checks;
}

const same = (a, b) => a.url === b.url && a.status === b.status && a.word === b.word && a.bust === b.bust;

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

// Returns { passed, lines }. Never exits the process.
//   listText: the content of existing.txt to use instead of the file on disk
export async function checkExisting({ saveBaseline = false, listText } = {}) {
  const lines = [];
  const out = (text) => lines.push(text);
  try {
    const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
    const haveList = listText !== undefined || fs.existsSync(LIST);
    const listed = haveList ? parseList(listText ?? fs.readFileSync(LIST, 'utf8')) : null;

    let checks;
    let passed = true;
    if (saveBaseline) {
      if (!listed) throw new CheckError(`${LIST} does not exist. Copy deploy/existing.txt.example and fill it in.`);
      checks = listed;
    } else {
      if (!baseline) throw new CheckError('no baseline yet. Run with --baseline before the first change on the server.');
      // Older baselines did not store what was expected; take it from the saved results.
      checks = baseline.checks || baseline.results.map((r) => ({ url: r.url, status: r.expected, word: r.word, bust: Boolean(r.bust) }));
      if (listed) {
        for (const want of checks) {
          const now = listed.find((c) => c.url === want.url);
          if (!now) { out(`FAIL  ${want.url} is in the baseline and no longer in existing.txt`); passed = false; }
          else if (!same(want, now)) { out(`FAIL  ${want.url}: existing.txt now expects something else than the baseline`); passed = false; }
        }
        for (const now of listed) {
          if (!checks.some((c) => c.url === now.url)) { out(`FAIL  ${now.url} is in existing.txt and not in the baseline`); passed = false; }
        }
        if (!passed) out('      If the change is meant, save a new baseline with --baseline while everything works.');
      }
    }

    const results = [];
    for (const check of checks) {
      const target = new URL(check.url);
      if (check.bust) target.searchParams.set('_hk', String(Date.now()));
      const res = await tryGet(target.href, { timeoutMs: 15000 });
      const statusOk = res.ok && res.status === check.status;
      const wordOk = check.word === '-' || (res.ok && res.body.includes(check.word));
      const got = res.ok ? res.status : `error ${res.error}`;
      results.push({ url: check.url, expected: check.status, got, word: check.word, bust: check.bust, pass: statusOk && wordOk });
      out(`${statusOk && wordOk ? 'ok  ' : 'FAIL'}  ${got}  ${check.url}${statusOk && wordOk ? '' : `  (expected ${check.status}, ${!statusOk ? 'status' : 'word missing'})`}`);
    }
    const certificates = {};
    for (const host of new Set(checks.map((check) => new URL(check.url).host))) {
      certificates[host] = await certificateExpiry(host);
      out(`${certificates[host].authorized ? 'ok  ' : 'FAIL'}  certificate ${host} valid to ${certificates[host].validTo || certificates[host].error}`);
    }
    passed = passed && results.every((r) => r.pass) && Object.values(certificates).every((c) => c.authorized);

    const snapshot = { at: new Date().toISOString(), checks, results, certificates };
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(path.join(STATE_DIR, `existing-${snapshot.at.replace(/[:.]/g, '-')}.json`), JSON.stringify(snapshot, null, 2));

    if (saveBaseline) {
      if (!passed) throw new CheckError('not saving a baseline: a check already fails. Fix the list or the service first.');
      fs.writeFileSync(BASELINE, JSON.stringify(snapshot, null, 2));
      out(`baseline saved: ${results.length} checks`);
    } else {
      for (const [host, cert] of Object.entries(certificates)) {
        const old = baseline.certificates[host];
        if (old && old.validTo !== cert.validTo) out(`note  certificate for ${host} changed: ${old.validTo} -> ${cert.validTo}`);
      }
      out(`compared with baseline from ${baseline.at}`);
    }
    out(passed ? 'existing services: all checks pass' : 'FAIL: an existing service does not answer as expected. Stop and restore the last change.');
    return { passed, lines };
  } catch (err) {
    if (!(err instanceof CheckError)) throw err;
    out(`FAIL: ${err.message}`);
    return { passed: false, lines };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await checkExisting({ saveBaseline: process.argv.includes('--baseline') });
  console.log(result.lines.join('\n'));
  process.exit(result.passed ? 0 : 1);
}
