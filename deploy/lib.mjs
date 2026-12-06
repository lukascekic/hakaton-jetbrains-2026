// Shared helpers for the deploy tools. No dependencies; needs Node 22+.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  for (const key of Object.keys(values)) {
    if (process.env[key]) values[key] = process.env[key];
  }
  for (const key of required) {
    if (process.env[key]) values[key] = process.env[key];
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
