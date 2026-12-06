// Manual checks of the game screen (order 05-2, item 8). Not part of `npm test`.
//
//   node client/test/e2e/game.e2e.mjs
//
// Builds the helper page (harness.html: the game alone, on a fake simulation),
// serves it from 127.0.0.1 on a free port and runs two checks:
//   A  Chromium on a slow network (RTT 150 ms, 1.6 Mbit/s down): from the start
//      of the navigation to the moment the game takes input, at most 2 s.
//   B  WebKit, 375x550 (about 528 px of world): the game draws, and the
//      inspection popup and the gate plates stay out of the thumb zone.
//      Screenshots go to client/test/e2e/out/ (not committed).
// The server here does not compress, so check A is on the careful side.
// Exit code: 0 all passed, 1 a check failed, 2 a browser is not installed.
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';
import { build } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = resolve(here, 'out');
const dist = resolve(out, 'dist');
const PAGE = '/client/test/e2e/harness.html';
const READY_LIMIT_MS = 2000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

let failed = 0;
let notRun = 0;
function report(name, ok, detail) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

async function buildHarness() {
  await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: 'client/test/e2e/out/dist',
      emptyOutDir: true,
      rollupOptions: { input: 'client/test/e2e/harness.html' },
    },
  });
}

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      const file = resolve(dist, `.${path}`);
      if (file !== dist && !file.startsWith(dist + sep)) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => done(server));
  });
}

/** Launches a browser, or returns null (and counts the check as not run) when it is not installed. */
async function launch(engine, name) {
  try {
    return await engine.launch();
  } catch (e) {
    const text = String(e?.message ?? e);
    if (!/Executable doesn't exist|playwright install/i.test(text)) throw e;
    notRun += 1;
    console.log(`NOT RUN  ${name}: the browser is not installed. Run: npx playwright install chromium webkit`);
    return null;
  }
}

const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const show = (r) => (r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}x${Math.round(r.h)}` : 'none');

async function waitReady(page) {
  const handle = await page.waitForFunction(() => window.__kodee?.readyAt ?? null, null, { timeout: 20000 });
  return handle.jsonValue();
}

// ---- A: Chromium on a slow network
async function checkSlowNetwork(base) {
  const name = 'A  Chromium, RTT 150 ms and 1.6 Mbit/s: ready for input within 2 s';
  const browser = await launch(chromium, name);
  if (browser === null) return;
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: 1.6e6 / 8,
      uploadThroughput: 750e3 / 8,
    });
    await page.goto(base + PAGE, { waitUntil: 'commit' });
    // readyAt is performance.now() of the page, so it counts from the start of the navigation.
    const readyAt = await waitReady(page);
    const net = await page.evaluate(() => {
      const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      return { requests: entries.length, bytes: entries.reduce((sum, e) => sum + (e.transferSize || 0), 0) };
    });
    report(name, readyAt <= READY_LIMIT_MS && errors.length === 0,
      `ready at ${Math.round(readyAt)} ms; ${net.requests} requests, ${Math.round(net.bytes / 1024)} kB by then${errors.length ? `; page errors: ${errors.join(' | ')}` : ''}`);
  } catch (e) {
    report(name, false, String(e?.message ?? e).split('\n')[0]);
  } finally {
    await browser.close();
  }
}

// ---- B: WebKit on the smallest screen
/** Counts the different colours on a grid of points of the game canvas. */
function countColours() {
  const canvas = document.querySelector('canvas');
  if (!canvas || canvas.width === 0 || canvas.height === 0) return 0;
  const ctx = canvas.getContext('2d');
  const seen = new Set();
  for (let i = 1; i < 24; i += 1) {
    for (let j = 1; j < 24; j += 1) {
      const d = ctx.getImageData(Math.floor((canvas.width * i) / 24), Math.floor((canvas.height * j) / 24), 1, 1).data;
      seen.add((d[0] << 16) | (d[1] << 8) | d[2]);
    }
  }
  return seen.size;
}

async function checkSmallScreen(base) {
  const title = 'B  WebKit 375x550';
  const browser = await launch(webkit, title);
  if (browser === null) return;
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 550 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const state of ['row', 'announce', 'hit', 'miss', 'air']) {
      const name = `${title}, ${state}`;
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      try {
        await page.goto(`${base}${PAGE}?state=${state}`);
        await waitReady(page);
        await page.waitForTimeout(300);
        const layout = await page.evaluate(() => window.__kodee.layout());
        const colours = await page.evaluate(countColours);
        await page.screenshot({ path: resolve(out, `webkit-375x550-${state}.png`) });

        const problems = [];
        if (colours < 4) problems.push(`the canvas looks blank (${colours} colours)`);
        if (errors.length) problems.push(`page errors: ${errors.join(' | ')}`);
        if (layout.popup && intersects(layout.popup, layout.thumb)) problems.push(`the popup (${show(layout.popup)}) is in the thumb zone`);
        if (state === 'announce' && !layout.popup) problems.push('no popup while a row is announced');
        if (state === 'row') {
          if (layout.plates.length < 2) problems.push(`${layout.plates.length} plates on screen, expected at least 2`);
          const low = layout.plates.filter((p) => intersects(p, layout.thumb));
          if (low.length) problems.push(`${low.length} plate(s) in the thumb zone (${low.map(show).join('; ')})`);
        }
        report(name, problems.length === 0, problems.length
          ? problems.join('; ')
          : `${colours} colours; thumb ${show(layout.thumb)}; popup ${show(layout.popup)}; ${layout.plates.length} plates`);
      } catch (e) {
        report(name, false, String(e?.message ?? e).split('\n')[0]);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}

await mkdir(out, { recursive: true });
await buildHarness();
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`harness at ${base}${PAGE}`);
try {
  await checkSlowNetwork(base);
  await checkSmallScreen(base);
} finally {
  await new Promise((done) => server.close(done));
}
console.log(`screenshots: ${out}`);
process.exitCode = failed > 0 ? 1 : notRun > 0 ? 2 : 0;
