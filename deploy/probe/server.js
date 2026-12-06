'use strict';
// Probe app for task 03, phase 1. It proves the path phone -> HTTPS -> our
// process, restart after a kill, and that one written number survives it.
// It is replaced by the real game image in phase 2; none of these routes stay.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Drill for checkpoint K2: an image built with DRILL_BROKEN exits on start,
// to show that a broken version is taken back automatically.
if (process.env.DRILL_BROKEN) {
  console.error('drill: this build exits on start, on purpose');
  process.exit(1);
}

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || '/data';
const VERSION = process.env.APP_VERSION || 'dev';
const TOKEN = process.env.PROBE_TOKEN || '';
const INSTANCE = crypto.randomBytes(6).toString('hex');
const STARTED_AT = new Date().toISOString();
const NUMBER_FILE = path.join(DATA_DIR, 'number.json');
const MAX_BODY_BYTES = 1024;
const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));

function send(res, status, body, type) {
  const payload = body === undefined ? '' : body;
  res.writeHead(status, {
    'Content-Type': type || 'application/json; charset=utf-8',
    // Nothing here may be cached by the browser, Cloudflare or Caddy.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value));
}

function readNumber() {
  try {
    return JSON.parse(fs.readFileSync(NUMBER_FILE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// Write to a temp file, flush it, then rename over the old one. A kill at any
// point leaves either the old complete file or the new complete file.
function writeNumber(value) {
  const record = { value, writtenAt: new Date().toISOString() };
  const tmp = `${NUMBER_FILE}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify(record));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, NUMBER_FILE);
  const dir = fs.openSync(DATA_DIR, 'r');
  try {
    fs.fsyncSync(dir);
  } finally {
    fs.closeSync(dir);
  }
  return record;
}

function tokenMatches(given) {
  if (!TOKEN || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(TOKEN).digest();
  return crypto.timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // Stop collecting; the handler answers 413 and closes the connection.
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://probe');
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /health') {
    return sendJson(res, 200, { ok: true, version: VERSION, instance: INSTANCE, startedAt: STARTED_AT });
  }
  if (route === 'GET /ping') {
    return send(res, 204);
  }
  if (route === 'GET /number') {
    const record = readNumber();
    return sendJson(res, 200, {
      value: record ? record.value : null,
      writtenAt: record ? record.writtenAt : null,
      instance: INSTANCE,
    });
  }
  if (route === 'POST /number') {
    // Fail closed: without a configured token nobody can write.
    if (!TOKEN) return sendJson(res, 503, { error: 'write token is not configured' });
    if (!tokenMatches(req.headers['x-probe-token'])) return sendJson(res, 401, { error: 'bad token' });
    let parsed;
    try {
      parsed = JSON.parse(await readBody(req));
    } catch (err) {
      res.setHeader('Connection', 'close');
      res.on('finish', () => req.destroy());
      return sendJson(res, err.status || 400, { error: 'body must be small JSON' });
    }
    if (!parsed || !Number.isSafeInteger(parsed.value)) {
      return sendJson(res, 400, { error: 'value must be an integer' });
    }
    const record = writeNumber(parsed.value);
    return sendJson(res, 200, { ok: true, value: record.value, writtenAt: record.writtenAt, instance: INSTANCE });
  }
  if (route === 'GET /') {
    return send(res, 200, PAGE, 'text/html; charset=utf-8');
  }
  return sendJson(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error('request failed:', err.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    else res.end();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`probe ${VERSION} instance ${INSTANCE} listening on ${PORT}, data in ${DATA_DIR}, writes ${TOKEN ? 'enabled' : 'disabled'}`);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
});
