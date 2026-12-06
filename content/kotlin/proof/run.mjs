#!/usr/bin/env node
// Compiles and runs every Kotlin proof file and compares the outcome with expect.json.
//
// Usage: node content/kotlin/proof/run.mjs [--out <file>] [--only <pair-id>] [--jobs <n>]
//
// Writes REZULTAT.md next to this script, or to --out. A run with --only writes nothing
// unless --out is given. Exits with 1 if any file fails.
//
// Compiler: KOTLIN_HOME, else the Kotlin plugin bundled with IntelliJ IDEA.
// Java: JAVA_HOME, else the IDE's bundled runtime (jbr), else `java` on PATH.
// The compiler is started through Java directly, so kotlinc.bat and PATH are not needed.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPILE_TIMEOUT_MS = 180_000;
const RUN_TIMEOUT_MS = 10_000;
const EXE = process.platform === 'win32' ? '.exe' : '';

function parseArgs(argv) {
  const args = { out: null, only: null, jobs: Math.max(1, Math.min(4, os.cpus().length - 1)) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') args.out = argv[++i];
    else if (a === '--only') args.only = argv[++i];
    else if (a === '--jobs') args.jobs = Math.max(1, Number(argv[++i]) || 1);
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function findKotlinHome() {
  const candidates = [];
  if (process.env.KOTLIN_HOME) candidates.push(process.env.KOTLIN_HOME);
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
    'C:\\Program Files\\JetBrains',
    '/Applications',
    path.join(os.homedir(), 'Applications'),
    '/opt',
  ].filter(Boolean);
  for (const root of roots) {
    const ides = listDir(root).filter((n) => /intellij|idea/i.test(n)).sort().reverse();
    for (const ide of ides) {
      candidates.push(path.join(root, ide, 'plugins', 'Kotlin', 'kotlinc'));
      candidates.push(path.join(root, ide, 'Contents', 'plugins', 'Kotlin', 'kotlinc'));
    }
  }
  return candidates.find((c) => fs.existsSync(path.join(c, 'lib', 'kotlin-compiler.jar')));
}

function findJava(kotlinHome) {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', `java${EXE}`));
  const ideHome = path.resolve(kotlinHome, '..', '..', '..');
  candidates.push(path.join(ideHome, 'jbr', 'bin', `java${EXE}`));
  candidates.push(path.join(ideHome, 'jbr', 'Contents', 'Home', 'bin', 'java'));
  const found = candidates.find((c) => fs.existsSync(c));
  return found ?? `java${EXE}`;
}

function javaInfo(java) {
  const r = spawnSync(java, ['-version'], { encoding: 'utf8' });
  if (r.error) throw new Error(`cannot start Java (${java}): ${r.error.message}`);
  const firstLine = (r.stderr || r.stdout).split(/\r?\n/)[0].trim();
  const m = firstLine.match(/version "(\d+)(?:\.(\d+))?/);
  let major = m ? Number(m[1]) : 0;
  if (major === 1 && m[2]) major = Number(m[2]);
  return { firstLine, major };
}

function kotlinVersion(kotlinHome) {
  try {
    return fs.readFileSync(path.join(kotlinHome, 'build.txt'), 'utf8').trim();
  } catch {
    return 'unknown';
  }
}

function runProc(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

// Kotlin names the class of top-level functions after the file: trap-1.kt -> Trap_1Kt.
function facadeClass(fileName) {
  const base = fileName.replace(/\.kt$/, '');
  const cap = base.charAt(0).toUpperCase() + base.slice(1);
  return `${cap.replace(/[^A-Za-z0-9_$]/g, '_')}Kt`;
}

function firstCompileError(text) {
  const line = text.split(/\r?\n/).find((l) => /\berror:/.test(l));
  if (!line) return text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  return line.slice(line.indexOf('error:') + 'error:'.length).trim();
}

function describeExpect(exp) {
  if (exp.compileError) return `compile error containing "${exp.compileError}"`;
  const parts = [];
  if ('stdout' in exp) parts.push(`stdout "${exp.stdout}"`);
  if (exp.throws) parts.push(`throws ${exp.throws}`);
  return parts.join(' + ');
}

function evaluate(exp, compile, run) {
  if (exp.compileError) {
    if (compile.code === 0) return { pass: false, got: 'compiled without error' };
    const all = `${compile.stderr}\n${compile.stdout}`;
    const got = `compile error: ${firstCompileError(all)}`;
    return { pass: all.toLowerCase().includes(exp.compileError.toLowerCase()), got };
  }
  if (compile.code !== 0) {
    return { pass: false, got: `compile error: ${firstCompileError(`${compile.stderr}\n${compile.stdout}`)}` };
  }
  if (run.timedOut) return { pass: false, got: `no result within ${RUN_TIMEOUT_MS / 1000} s` };
  const out = run.stdout.replace(/\r\n/g, '\n').trimEnd();
  const parts = [];
  let pass = true;
  if ('stdout' in exp || !exp.throws) {
    parts.push(`stdout "${out}"`);
    if ('stdout' in exp && out !== exp.stdout) pass = false;
  }
  const thrown = run.stderr.match(/Exception in thread "main" ([\w.$]+)/);
  if (thrown) parts.push(`throws ${thrown[1]}`);
  if (exp.throws) {
    if (!thrown || !thrown[1].split('.').pop().endsWith(exp.throws)) pass = false;
  } else if (run.code !== 0) {
    pass = false;
    if (!thrown) parts.push(`exit ${run.code}: ${run.stderr.split(/\r?\n/)[0]}`);
  }
  return { pass, got: parts.join(' + ') };
}

function proofHash(expectText, pairs) {
  const h = createHash('sha256');
  h.update(`expect.json\n${expectText.replace(/\r\n/g, '\n')}\n`);
  for (const pair of [...pairs].sort()) {
    for (const file of listDir(path.join(HERE, pair)).filter((f) => f.endsWith('.kt')).sort()) {
      const text = fs.readFileSync(path.join(HERE, pair, file), 'utf8').replace(/\r\n/g, '\n');
      h.update(`${pair}/${file}\n${text}\n`);
    }
  }
  return h.digest('hex').slice(0, 16);
}

function localTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} (${sign}${oh}:${om})`;
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const expectText = fs.readFileSync(path.join(HERE, 'expect.json'), 'utf8');
  const expect = JSON.parse(expectText);
  const allPairs = Object.keys(expect);
  if (args.only && !allPairs.includes(args.only)) throw new Error(`no pair "${args.only}" in expect.json`);
  const pairs = args.only ? [args.only] : allPairs;

  const kotlinHome = findKotlinHome();
  if (!kotlinHome) throw new Error('Kotlin compiler not found: set KOTLIN_HOME to the kotlinc folder');
  const java = findJava(kotlinHome);
  const jinfo = javaInfo(java);
  const lib = (name) => path.join(kotlinHome, 'lib', name);
  const coroutines = lib('kotlinx-coroutines-core-jvm.jar');
  if (!fs.existsSync(coroutines)) throw new Error(`missing ${coroutines}`);
  const jvmFlags = ['-Xmx512M', '-Xms128M'];
  if (jinfo.major >= 24) jvmFlags.push('--enable-native-access=ALL-UNNAMED', '--sun-misc-unsafe-memory-access=allow');

  // One job per file; a file listed in expect.json but missing on disk, or present but not listed, fails.
  const jobs = [];
  for (const pair of pairs) {
    const onDisk = listDir(path.join(HERE, pair)).filter((f) => f.endsWith('.kt'));
    const names = new Set([...Object.keys(expect[pair]), ...onDisk]);
    for (const file of [...names].sort()) jobs.push({ pair, file, exp: expect[pair][file], exists: onDisk.includes(file) });
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kotlin-proof-'));
  console.log(`kotlinc ${kotlinVersion(kotlinHome)} · ${jinfo.firstLine} · ${jobs.length} files · ${args.jobs} at a time`);
  try {
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        if (!job.exp) Object.assign(job, { pass: false, got: 'file is not in expect.json' });
        else if (!job.exists) Object.assign(job, { pass: false, got: 'file is missing' });
        else {
          const outDir = path.join(work, job.pair, job.file.replace(/\.kt$/, ''));
          fs.mkdirSync(outDir, { recursive: true });
          const src = path.join(HERE, job.pair, job.file);
          const compile = await runProc(java, [
            ...jvmFlags, `-Dkotlin.home=${kotlinHome}`,
            '-cp', lib('kotlin-preloader.jar'), 'org.jetbrains.kotlin.preloading.Preloader',
            '-cp', lib('kotlin-compiler.jar'), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
            src, '-cp', coroutines, '-d', outDir, '-nowarn',
          ], COMPILE_TIMEOUT_MS);
          let run = null;
          if (compile.code === 0 && !job.exp.compileError) {
            let cls = facadeClass(job.file);
            if (!fs.existsSync(path.join(outDir, `${cls}.class`))) {
              const facades = listDir(outDir).filter((f) => f.endsWith('Kt.class'));
              if (facades.length === 1) cls = facades[0].replace(/\.class$/, '');
            }
            const cp = [outDir, lib('kotlin-stdlib.jar'), coroutines].join(path.delimiter);
            run = await runProc(java, ['-cp', cp, cls], RUN_TIMEOUT_MS);
          }
          Object.assign(job, evaluate(job.exp, compile, run));
        }
        console.log(`${job.pass ? 'PASS' : 'FAIL'}  ${job.pair}/${job.file}  ${job.got}`);
      }
    };
    await Promise.all(Array.from({ length: args.jobs }, worker));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  const pairRows = pairs.map((pair) => {
    const mine = jobs.filter((j) => j.pair === pair);
    const ok = mine.filter((j) => j.pass).length;
    return { pair, ok, total: mine.length, pass: ok === mine.length };
  });
  const filesOk = jobs.filter((j) => j.pass).length;
  const pairsOk = pairRows.filter((p) => p.pass).length;

  const lines = [
    '# REZULTAT: Kotlin proof',
    '',
    '<!-- Generated by run.mjs. Do not edit by hand; run it again. -->',
    '',
    `- Run: ${localTimestamp()}`,
    `- Kotlin compiler: ${kotlinVersion(kotlinHome)}`,
    `- Java: ${jinfo.firstLine}`,
    `- OS: ${process.platform} ${process.arch}`,
    `- Proof files hash: \`${proofHash(expectText, allPairs)}\` (expect.json and every .kt file; check-pack.mjs compares it)`,
    `- Scope: ${args.only ? `only ${args.only}` : 'all pairs'}`,
    '',
    '## Files',
    '',
    '| Pair | File | Expected | Got | Result |',
    '|---|---|---|---|---|',
    ...jobs.map((j) => `| ${j.pair} | ${j.file} | ${cell(j.exp ? describeExpect(j.exp) : '-')} | ${cell(j.got)} | ${j.pass ? 'PASS' : 'FAIL'} |`),
    '',
    '## Pairs',
    '',
    '| Pair | Files | Result |',
    '|---|---|---|',
    ...pairRows.map((p) => `| ${p.pair} | ${p.ok}/${p.total} | ${p.pass ? 'PASS' : 'FAIL'} |`),
    '',
    `Total: ${filesOk}/${jobs.length} files, ${pairsOk}/${pairRows.length} pairs.`,
    '',
  ];
  const out = args.out ?? (args.only ? null : path.join(HERE, 'REZULTAT.md'));
  if (out) {
    fs.writeFileSync(out, lines.join('\n'));
    console.log(`wrote ${path.relative(process.cwd(), out) || out}`);
  }
  console.log(`Total: ${filesOk}/${jobs.length} files, ${pairsOk}/${pairRows.length} pairs.`);
  process.exitCode = filesOk === jobs.length ? 0 : 1;
}

main().catch((err) => {
  console.error(`run.mjs: ${err.message}`);
  process.exitCode = 2;
});
