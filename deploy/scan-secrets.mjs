#!/usr/bin/env node
// Acceptance criterion 5: no secret in the repo, its history, or the session
// records that are on this laptop.
//
//   node deploy/scan-secrets.mjs --self-test          prove the scanner finds planted values
//   node deploy/scan-secrets.mjs [session-dir ...]    scan repo, history and session records
//
// Prints file, line and the pattern name. It never prints the matched value.
// What it cannot read it reports as NOT CHECKED; that is not a pass.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { DEPLOY_DIR, REPO_ROOT, fail } from './lib.mjs';

// Names declared in .env.example: any of them followed by a real value is a finding.
function envNames() {
  const file = path.join(DEPLOY_DIR, '.env.example');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter(Boolean);
}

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
    { name: 'token-field', re: /\b[A-Za-z-]*(?:token|api-key|apikey|secret)["']?\s*[:=]\s*["']?(?=[A-Za-z0-9._~+/-]*\d)([A-Za-z0-9._~+/-]{16,})/i },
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
  return patterns;
}

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Values that leaked and were then replaced by their owner. The file holds
// SHA-256 of the value part of the match, so one line covers every form in
// which the same value appears. The value itself is never stored. A listed value is reported,
// but it no longer fails the scan: it opens nothing any more.
function revokedHashes() {
  const file = path.join(DEPLOY_DIR, 'revoked.sha256');
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+(.*)$/.exec(line.trim());
    if (match) map.set(match[1], match[2]);
  }
  return map;
}

function scanText(text, label, patterns, findings) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    // Session records are JSON: a value that followed a line break is stored
    // right after the two characters \n. Turn such escapes into spaces, or
    // the word-boundary anchors would miss it.
    const line = lines[i].replace(/\\[nrt"]/g, ' ');
    for (const pattern of patterns) {
      const match = pattern.re.exec(line);
      if (match) findings.push({ where: `${label}:${i + 1}`, pattern: pattern.name, hash: hashOf(match[1] ?? match[0]) });
    }
  }
}

function scanFile(file, label, patterns, findings) {
  let text;
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.subarray(0, 8000).includes(0)) return; // binary
    text = buffer.toString('utf8');
  } catch (err) {
    findings.notChecked.push(`${label} (${err.code || err.message})`);
    return;
  }
  scanText(text, label, patterns, findings);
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
  };
  for (const name of envNames()) planted[`env:${name}`] = `${name}=` + fill(16, 'k');

  let failed = false;
  for (const [name, value] of Object.entries(planted)) {
    const file = path.join(dir, `${name.replace(/[^a-z0-9]/gi, '_')}.txt`);
    fs.writeFileSync(file, `line one\n${value}\nline three\n`);
    const findings = Object.assign([], { notChecked: [] });
    scanFile(file, path.basename(file), patterns, findings);
    const hit = findings.some((f) => f.pattern === name && f.where.endsWith(':2'));
    console.log(`${hit ? 'ok  ' : 'FAIL'}  planted ${name} ${hit ? 'found on line 2' : 'NOT found'}`);
    if (!hit) failed = true;
  }
  // The same must hold through the two other routes: a JSON session record
  // (one long escaped line) and a line added in git history.
  const session = path.join(dir, 'session.jsonl');
  fs.writeFileSync(session, JSON.stringify({ role: 'user', text: `here it is\n${planted['github-token']}\n` }) + '\n');
  const sessionFindings = Object.assign([], { notChecked: [] });
  scanFile(session, 'session.jsonl', patterns, sessionFindings);
  const sessionHit = sessionFindings.some((f) => f.pattern === 'github-token');
  console.log(`${sessionHit ? 'ok  ' : 'FAIL'}  planted value inside a JSON session record ${sessionHit ? 'found' : 'NOT found'}`);
  if (!sessionHit) failed = true;

  const clean = path.join(dir, 'clean.txt');
  const cleanLines = [];
  for (const name of envNames()) cleanLines.push(`${name}=`, `${name}=<set on the server>`, `${name}=$(openssl rand -hex 16)`);
  cleanLines.push('https://example.rs/path', 'user@host:/srv/app', 'secret: process.env.SESSION_SECRET', '');
  fs.writeFileSync(clean, cleanLines.join(String.fromCharCode(10)));
  const cleanFindings = Object.assign([], { notChecked: [] });
  scanFile(clean, 'clean.txt', patterns, cleanFindings);
  console.log(`${cleanFindings.length === 0 ? 'ok  ' : 'FAIL'}  clean file gives ${cleanFindings.length} findings`);
  if (cleanFindings.length !== 0) failed = true;

  fs.rmSync(dir, { recursive: true, force: true });
  if (failed) fail('self-test failed: the scanner cannot be trusted as it is.');
  console.log(`self-test: pass, ${Object.keys(planted).length} planted patterns found, nothing printed but names`);
}

const patterns = buildPatterns();
if (process.argv.includes('--self-test')) {
  selfTest(patterns);
  process.exit(0);
}

const findings = Object.assign([], { notChecked: [] });
const scopes = [];

// Working tree (tracked, and untracked but not ignored) and every line ever
// added on any branch.
function scanRepo(root, label) {
  let files;
  try {
    files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root })
      .toString('utf8').split('\0').filter(Boolean);
  } catch {
    findings.notChecked.push(`${label} at ${root} (not a git repository)`);
    return;
  }
  for (const file of files) scanFile(path.join(root, file), `${label}/${file}`, patterns, findings);
  scopes.push(`${label} working tree: ${files.length} files`);

  const history = spawnSync('git', ['log', '--all', '-p', '--no-color', '--format=commit %h'], { cwd: root, maxBuffer: 1 << 30 });
  if (history.status !== 0) {
    findings.notChecked.push(`${label} history (git log failed)`);
    return;
  }
  let commit = '?';
  let commits = 0;
  for (const line of history.stdout.toString('utf8').split('\n')) {
    if (line.startsWith('commit ')) { commit = line.slice(7); commits++; continue; }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const added = line.replace(/\\[nrt"]/g, ' ');
    for (const pattern of patterns) {
      const match = pattern.re.exec(added);
      if (match) findings.push({ where: `${label}-history/${commit}`, pattern: pattern.name, hash: hashOf(match[1] ?? match[0]) });
    }
  }
  scopes.push(`${label} history: ${commits} commits, all branches`);
}

// 1. This repo. 2. Other repos named with --repo, e.g. the task state repo.
scanRepo(REPO_ROOT, 'repo');
const args = process.argv.slice(2);
const sessionArgs = [];
for (let k = 0; k < args.length; k++) {
  if (args[k] === '--repo') { scanRepo(path.resolve(args[++k]), `repo:${path.basename(args[k])}`); continue; }
  if (!args[k].startsWith('--')) sessionArgs.push(args[k]);
}

// 3. Session records given as arguments (folders or files).
if (sessionArgs.length === 0) {
  findings.notChecked.push('session records (no folder given)');
} else {
  for (const arg of sessionArgs) {
    if (!fs.existsSync(arg)) { findings.notChecked.push(`session records ${arg} (does not exist)`); continue; }
    const files = fs.statSync(arg).isDirectory() ? listFiles(arg) : [arg];
    for (const file of files) scanFile(file, `session/${path.basename(file)}`, patterns, findings);
    scopes.push(`session records: ${files.length} files under ${arg}`);
  }
}

console.log('checked:');
for (const scope of scopes) console.log(`  ${scope}`);
if (findings.notChecked.length) {
  console.log('NOT CHECKED:');
  for (const item of findings.notChecked) console.log(`  ${item}`);
}
const revoked = revokedHashes();
const printHashes = process.argv.includes('--print-hashes');
const live = [];
const dead = [];
const seen = new Set();
for (const f of findings) {
  const key = `${f.where}  ${f.pattern}`;
  if (seen.has(key)) continue;
  seen.add(key);
  (revoked.has(f.hash) ? dead : live).push(f);
}
if (dead.length) {
  console.log('replaced values still present in the records (they open nothing any more):');
  for (const f of dead) console.log(`  ${f.where}  ${f.pattern}  [${revoked.get(f.hash)}]`);
}
if (live.length) {
  console.log('findings (value not shown):');
  // The hash is printed only on request, to list a value in revoked.sha256
  // AFTER its owner has replaced it.
  for (const f of live) console.log(`  ${f.where}  ${f.pattern}${printHashes ? `  sha256=${f.hash}` : ''}`);
  fail(`${live.length} possible secrets. Stop: the owner replaces each real one before anything is released.`);
}
console.log(findings.notChecked.length ? 'no live findings in what was checked; see NOT CHECKED above' : 'no live findings');
