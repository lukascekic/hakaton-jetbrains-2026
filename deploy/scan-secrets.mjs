#!/usr/bin/env node
// Acceptance criterion 5: no secret in the repo, its history, the task state
// repo, or the session records that are on this laptop.
//
//   node deploy/scan-secrets.mjs --self-test
//   node deploy/scan-secrets.mjs [--repo <other repo>]... <session folder or file>...
//
// Prints file, line and the pattern name. It never prints the matched value.
//
// Exit codes: 0 nothing live found and everything asked for was read ·
// 1 a possible secret · 5 a source was not read (no session folder given, a
// folder missing, git failed). "Not read" is never a pass; --allow-unchecked
// turns 5 into 0 for a run that knowingly covers less.
//
// What this can and cannot show: it finds the patterns below in the sources
// it reads. A secret in another shape, or in a record kept elsewhere, is not
// found. A value listed in revoked.sha256 was replaced by its owner; it is
// reported, and it remains in the record.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEPLOY_DIR, REPO_ROOT, fail } from './lib.mjs';

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Names declared in .env.example: any of them followed by a real value is a finding.
function envNames() {
  const file = path.join(DEPLOY_DIR, '.env.example');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter(Boolean);
}

// Where a pattern has a capture group, the group is the secret value. The hash
// is taken of the value, so every form of the same value gives the same hash.
function buildPatterns() {
  const patterns = [
    { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { name: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/ },
    { name: 'api-key', re: /\bsk-[A-Za-z0-9_-]{24,}/ },
    { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'bearer-token', re: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/ },
    // A token carried in a URL, after # ? or &. This is how the probe write
    // token travels to the phone, and how one was pasted into a chat.
    { name: 'token-in-url', re: /[#?&](?:t|token|access_token|key|api_key|apikey|secret)=([A-Za-z0-9._~-]{16,})/ },
    // A header or field whose name ends in token, key or secret, followed by
    // a long value that contains a digit (so property paths do not match).
    // No "/" in the value: a file path after such a generic word is not a secret.
    { name: 'token-field', re: /\b[A-Za-z-]*(?:token|api-key|apikey|secret)["']?\s*[:=]\s*["']?(?=[A-Za-z0-9._~+-]*\d)([A-Za-z0-9._~+-]{16,})(?![A-Za-z0-9._~+/-])/i },
    // A known header that carries a credential: "Name: value", with the whole
    // Base64 alphabet, "/" and "=" included.
    { name: 'token-header', re: /\b(?:x-probe-token|x-api-key|x-auth-token|api-key|x-[a-z-]*-token)\s*:\s*([A-Za-z0-9._~+/=-]{16,})/i },
    // A URL that carries user and password before the host; the password
    // part must look like a value, and a few documentation words are skipped.
    { name: 'url-with-password', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`<>{}$]+:(?!(?:password|passwd|secret|changeme|example|placeholder)@)[^\s@/'"`<>{}$*.]{6,}@[A-Za-z0-9.-]+/ },
  ];
  for (const name of envNames()) {
    // NAME=value, or "NAME": "value", where the value has at least 8
    // characters and is not a placeholder. No space is allowed after "=", so
    // an empty NAME= followed by other text is not a finding.
    patterns.push({ name: `env:${name}`, re: new RegExp(`\\b${name}["']?(?:=|\\s*:\\s*)["']?(?![<$\\[{(.]|changeme|example|placeholder|redacted|value\\b|vrednost\\b)([A-Za-z0-9+/_-]{8,})`, 'i') });
  }
  // Every match on a line counts, not only the first: one line of a session
  // record can hold a whole conversation.
  return patterns.map((p) => ({ name: p.name, re: new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`) }));
}

function scanLine(line, where, patterns, findings) {
  // Session records are JSON: a value that followed a line break is stored
  // right after the two characters \n. Turn such escapes into spaces, or the
  // word-boundary anchors would miss it.
  const text = line.replace(/\\[nrt"]/g, ' ');
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern.re)) {
      findings.push({ where, pattern: pattern.name, hash: hashOf(match[1] ?? match[0]) });
    }
  }
}

// Returns true when the file was read as text.
function scanFile(file, label, patterns, findings, notChecked) {
  let text;
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.subarray(0, 8000).includes(0)) return false; // binary
    text = buffer.toString('utf8');
  } catch (err) {
    notChecked.push(`${label} (${err.code || err.message})`);
    return false;
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) scanLine(lines[i], `${label}:${i + 1}`, patterns, findings);
  return true;
}

// Values that leaked and were then replaced by their owner: SHA-256 of the
// value, then what it was. A listed value is reported but does not fail the run.
function readRevoked(file = path.join(DEPLOY_DIR, 'revoked.sha256')) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+(.*)$/.exec(line.trim());
    if (match) map.set(match[1], match[2]);
  }
  return map;
}

// Splits findings into live and replaced. Two different values at the same
// place under the same pattern are two findings.
function classify(findings, revoked) {
  const live = [];
  const dead = [];
  const seen = new Set();
  for (const f of findings) {
    const key = `${f.where}|${f.pattern}|${f.hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (revoked.has(f.hash) ? dead : live).push(f);
  }
  return { live, dead };
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

// Working tree (tracked, and untracked but not ignored) and every line ever
// added on any branch.
function scanRepo(root, label, patterns, findings, notChecked, scopes) {
  let files;
  try {
    files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8').split('\0').filter(Boolean);
  } catch {
    notChecked.push(`${label} at ${root} (not a git repository)`);
    return;
  }
  for (const file of files) scanFile(path.join(root, file), `${label}/${file}`, patterns, findings, notChecked);
  scopes.push(`${label} working tree: ${files.length} files`);

  const history = spawnSync('git', ['log', '--all', '-p', '--no-color', '--format=commit %h'], { cwd: root, maxBuffer: 1 << 30 });
  if (history.status !== 0) {
    notChecked.push(`${label} history (git log failed)`);
    return;
  }
  let commit = '?';
  let commits = 0;
  for (const line of history.stdout.toString('utf8').split('\n')) {
    if (line.startsWith('commit ')) { commit = line.slice(7); commits++; continue; }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    scanLine(line, `${label}-history/${commit}`, patterns, findings);
  }
  scopes.push(`${label} history: ${commits} commits, all branches`);
}

function selfTest(patterns) {
  // Planted values are assembled at run time, so this source file and the
  // session record of writing it do not contain them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-self-test-'));
  const fill = (n, ch = 'a') => ch.repeat(n);
  const planted = {
    'private-key': ['-----BEGIN', 'OPENSSH', 'PRIVATE KEY-----'].join(' '),
    'github-token': 'gh' + 'p_' + fill(36, 'Z'),
    'api-key': 's' + 'k-' + fill(30, 'q'),
    'aws-access-key': 'AK' + 'IA' + fill(16, 'B'),
    'bearer-token': 'Authorization: Bea' + 'rer ' + fill(32, 'x'),
    'url-with-password': 'postgres' + '://user:' + fill(12, 'p') + '@db.internal/app',
    'token-in-url': 'https://example.rs/#' + 't=' + fill(32, '5'),
    'token-field': 'X-Probe-' + 'Token: ' + fill(31, 'c') + '7',
    'token-header': 'X-Api-' + 'Key: ' + 'ab12/cd34+ef56/gh78==',
  };
  for (const name of envNames()) planted[`env:${name}`] = `${name}=` + fill(16, 'k');

  let failed = false;
  const check = (pass, text) => { console.log(`${pass ? 'ok  ' : 'FAIL'}  ${text}`); if (!pass) failed = true; };
  const scanOne = (file) => { const findings = []; scanFile(file, path.basename(file), patterns, findings, []); return findings; };

  for (const [name, value] of Object.entries(planted)) {
    const file = path.join(dir, `${name.replace(/[^a-z0-9]/gi, '_')}.txt`);
    fs.writeFileSync(file, `line one\n${value}\nline three\n`);
    check(scanOne(file).some((f) => f.pattern === name && f.where.endsWith(':2')), `planted ${name} found on line 2`);
  }

  // A JSON session record: one long escaped line.
  const session = path.join(dir, 'session.jsonl');
  fs.writeFileSync(session, JSON.stringify({ role: 'user', text: `here it is\n${planted['github-token']}\n` }) + '\n');
  check(scanOne(session).some((f) => f.pattern === 'github-token'), 'planted value inside a JSON session record found');

  // Two different tokens on ONE line, the first already replaced by its owner:
  // the second must still be reported as live.
  const first = fill(32, '5');
  const second = fill(31, '5') + '6';
  const twoFile = path.join(dir, 'two.jsonl');
  fs.writeFileSync(twoFile, JSON.stringify({ text: `https://example.rs/#${'t'}=${first} then https://example.rs/#${'t'}=${second}` }) + '\n');
  const two = classify(scanOne(twoFile), new Map([[hashOf(first), 'replaced, self-test']]));
  check(two.dead.length === 1 && two.live.length === 1 && two.live[0].hash === hashOf(second),
    'two tokens on one line, the first replaced: the second is reported as live');

  const cleanLines = [];
  for (const name of envNames()) cleanLines.push(`${name}=`, `${name}=<set on the server>`, `${name}=$(openssl rand -hex 16)`);
  cleanLines.push('https://example.rs/path', 'user@host:/srv/app', 'secret: process.env.SESSION_SECRET', 'token: projects/hakaton/tasks/03-server/task.md:0', '');
  const clean = path.join(dir, 'clean.txt');
  fs.writeFileSync(clean, cleanLines.join(String.fromCharCode(10)));
  check(scanOne(clean).length === 0, 'clean file gives no findings');

  // A run that could not read a session record must not exit 0.
  const self = fileURLToPath(import.meta.url);
  const noSession = spawnSync(process.execPath, [self], { encoding: 'utf8' });
  check(noSession.status === 5, `a run without a session folder exits 5, not 0 (got ${noSession.status})`);
  const missing = spawnSync(process.execPath, [self, path.join(dir, 'no-such-folder')], { encoding: 'utf8' });
  check(missing.status === 5, `a run with a missing session folder exits 5, not 0 (got ${missing.status})`);
  const emptyDir = path.join(dir, 'empty-folder');
  fs.mkdirSync(emptyDir);
  const empty = spawnSync(process.execPath, [self, emptyDir], { encoding: 'utf8' });
  check(empty.status === 5, `a run with an empty session folder exits 5, not 0 (got ${empty.status})`);

  fs.rmSync(dir, { recursive: true, force: true });
  if (failed) fail('self-test failed: the scanner cannot be trusted as it is.');
  console.log(`self-test: pass, ${Object.keys(planted).length} planted patterns found, nothing printed but names`);
}

const patterns = buildPatterns();
if (process.argv.includes('--self-test')) {
  selfTest(patterns);
  process.exit(0);
}

const findings = [];
const notChecked = [];
const scopes = [];

// 1. This repo. 2. Other repos named with --repo, e.g. the task state repo.
scanRepo(REPO_ROOT, 'repo', patterns, findings, notChecked, scopes);
const args = process.argv.slice(2);
const sessionArgs = [];
for (let k = 0; k < args.length; k++) {
  if (args[k] === '--repo') { const root = path.resolve(args[++k]); scanRepo(root, `repo:${path.basename(root)}`, patterns, findings, notChecked, scopes); continue; }
  if (!args[k].startsWith('--')) sessionArgs.push(args[k]);
}

// 3. Session records given as arguments (folders or files).
if (sessionArgs.length === 0) {
  notChecked.push('session records (no folder given)');
} else {
  for (const arg of sessionArgs) {
    if (!fs.existsSync(arg)) { notChecked.push(`session records ${arg} (does not exist)`); continue; }
    const files = fs.statSync(arg).isDirectory() ? listFiles(arg) : [arg];
    let read = 0;
    for (const file of files) if (scanFile(file, `session/${path.basename(file)}`, patterns, findings, notChecked)) read++;
    // Zero records read is not a pass: an empty folder proves nothing.
    if (read === 0) notChecked.push(`session records ${arg} (no text file in it)`);
    else scopes.push(`session records: ${read} files read under ${arg}`);
  }
}

console.log('checked:');
for (const scope of scopes) console.log(`  ${scope}`);
if (notChecked.length) {
  console.log('NOT CHECKED:');
  for (const item of notChecked) console.log(`  ${item}`);
}

const printHashes = process.argv.includes('--print-hashes');
const revoked = readRevoked();
const { live, dead } = classify(findings, revoked);
if (dead.length) {
  console.log('replaced values still present in the records (they open nothing any more, and they remain there):');
  for (const f of dead) console.log(`  ${f.where}  ${f.pattern}  [${revoked.get(f.hash)}]`);
}
if (live.length) {
  console.log('findings (value not shown):');
  // The hash is printed only on request, to list a value in revoked.sha256
  // AFTER its owner has replaced it.
  for (const f of live) console.log(`  ${f.where}  ${f.pattern}${printHashes ? `  sha256=${f.hash}` : ''}`);
  fail(`${live.length} possible secrets. Stop: the owner replaces each real one before anything is released.`);
}
if (notChecked.length && !process.argv.includes('--allow-unchecked')) {
  console.log('no live findings in what was read, but not everything was read: this is not a pass');
  process.exit(5);
}
console.log(notChecked.length ? 'no live findings in what was read (some sources knowingly not read)' : 'no live findings');
