// Shared helpers for the deploy tools. No dependencies; needs Node 22+.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

export const DEPLOY_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.dirname(DEPLOY_DIR);
export const STATE_DIR = path.join(DEPLOY_DIR, '.state');

// Reads KEY=VALUE lines from deploy/local.env. Environment variables win.
export function loadLocalEnv(required = []) {
  const file = path.join(DEPLOY_DIR, 'local.env');
  const values = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && !line.trim().startsWith('#')) values[match[1]] = match[2];
    }
  }
  // Every HAKATON_* variable of the environment wins over the file, whether
  // or not the file names it.
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('HAKATON_') && value) values[key] = value;
  }
  for (const key of required) {
    if (!values[key]) fail(`${key} is not set. Copy deploy/local.env.example to deploy/local.env and fill it in.`);
  }
  return values;
}

export function fail(message, code = 1) {
  console.error(`FAIL: ${message}`);
  process.exit(code);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// GET that never throws: returns { ok, status, body, error }.
export async function tryGet(url, { timeoutMs = 3000, headers = {} } = {}) {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      redirect: 'manual',
      headers: { 'Cache-Control': 'no-cache', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: true, status: res.status, body: await res.text(), headers: res.headers };
  } catch (err) {
    return { ok: false, status: 0, body: '', error: err.cause?.code || err.name || String(err) };
  }
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ---- remote side ---------------------------------------------------------

// Runs commands on the server through one ssh connection that is opened once
// (a key passphrase is asked for once). With HAKATON_SSH=local the commands
// run on this machine instead; that is for the dry run of the tools only.
export function openRemote(env) {
  const local = env.HAKATON_SSH === 'local';
  const dir = env.HAKATON_DIR || '/srv/hakaton';
  const options = ['-o', 'ControlMaster=auto', '-o', `ControlPath=/tmp/hakaton-ssh-${process.pid}.sock`, '-o', 'ControlPersist=300'];
  if (!local) {
    const first = spawnSync('ssh', [...options, env.HAKATON_SSH, 'true'], { stdio: 'inherit' });
    // The address of the server is not repeated in messages: they end up in chats.
    if (first.status !== 0) fail('cannot connect to the server over ssh (HAKATON_SSH in deploy/local.env).');
    process.on('exit', () => spawnSync('ssh', [...options, '-O', 'exit', env.HAKATON_SSH], { stdio: 'ignore' }));
  }
  // The variable is exported as its own statement: a prefix assignment
  // ("VAR=x cmd") is not allowed in front of a subshell or a compound command.
  const wrap = (command) => (local
    ? ['sh', ['-c', `HAKATON_DIR='${dir}'; export HAKATON_DIR; ${command}`]]
    : ['ssh', [...options, env.HAKATON_SSH, `HAKATON_DIR='${dir}'; export HAKATON_DIR; ${command}`]]);

  // run(command, { input, from, rawTo }) -> { code, out }
  //   input: a string or Buffer sent to stdin
  //   from:  a child process whose stdout is piped to stdin
  function run(command, { input, from, rawTo } = {}) {
    return new Promise((resolve) => {
      const [bin, args] = wrap(command);
      const child = spawn(bin, args, { stdio: [input !== undefined || from ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      let out = '';
      // rawTo: a writable stream that receives stdout as bytes (a tar, for example).
      if (rawTo) child.stdout.pipe(rawTo);
      else child.stdout.on('data', (chunk) => { out += chunk; });
      child.stderr.on('data', (chunk) => { out += chunk; });
      if (from) from.stdout.pipe(child.stdin);
      else if (input !== undefined) child.stdin.end(input);
      child.on('close', (code) => resolve({ code, out: out.trim() }));
    });
  }
  // Calls deploy/remote.sh on the server.
  const tool = (args, extra) => run(`sh '${dir}/remote.sh' ${args}`, extra);
  return { run, tool, dir, local };
}

export function git(args) {
  const res = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  if (res.status !== 0) fail(`git ${args.join(' ')} failed: ${res.stderr.trim()}`);
  return res.stdout.trim();
}
