// Booth screen in three real engines, without starting a server: page.route
// serves the built dist/web and answers /api/tablet itself.
// Run after `npm run build`:  node tablet/test/e2e.mjs [screenshot dir]
// E2E_BROWSERS=webkit,chromium picks the engines (default: all three).
// Exit code 1 if any check fails.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';

const ROOT = new URL('../../dist/web/', import.meta.url);
const ORIGIN = 'https://booth.test';
const KEY = 'display-key-e2e';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const OURS = { 'Content-Type': 'application/json', 'X-Contract-Version': '3', 'Cache-Control': 'no-store' };
const out = process.argv[2] ?? 'e2e-out';
const ENGINES = { webkit, chromium, firefox };
const WANTED = (process.env.E2E_BROWSERS ?? 'webkit,chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean);
mkdirSync(out, { recursive: true });

const nicks = ['Mika', 'Ana', 'Kodee-4821', 'Jova', 'Kodee-3310', 'Lena', 'Kodee-9077', 'Zoka'];
const SAMPLE = {
  v: 18377,
  verifyMode: 'replay',
  event: { name: 'Hakaton 2026', prizes: 'Kodee for the hour record' },
  joinUrl: 'https://hakaton.autoservisx.rs/',
  hour: { hour: 495922, label: '10:00–11:00', closesInSec: 1740 },
  bank: { required: true, symbols: 10, code: [3, 0, 5], changesInSec: 41 },
  tower: [...nicks.map((nick, i) => ({ nick, height: 90 + i * 140 })), ...Array.from({ length: 30 }, (_, i) => ({ nick: `p${i}`, height: 10 + i }))],
  table: nicks.map((nick, i) => ({ rank: i + 1, nick, height: 1290 - i * 110, verify: i === 3 ? 'bounds' : 'replay' })),
  recruiters: nicks.slice(0, 5).map((nick, i) => ({ rank: i + 1, nick, count: 5 - i })),
  record: { nick: 'Mika', height: 1290, verify: 'replay' },
  stats: { playingNow: 12, playersThisHour: 57 },
};

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

async function open(browser, size, api) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => {
    problems.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  page.on('response', (r) => r.status() >= 400 && !r.url().includes('/api/') && problems.push(`HTTP ${r.status()} ${r.url()}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`));
  });
  const seen = { key: null };
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/tablet') {
      seen.key = route.request().headers()['x-display-key'] ?? null;
      return api(route);
    }
    const path = url.pathname === '/tablet/' ? 'tablet/index.html' : url.pathname.slice(1);
    const file = new URL(path, ROOT);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  });
  await page.goto(`${ORIGIN}/tablet/#k=${KEY}`);
  return { context, page, problems, seen };
}

// Playwright's WebKit screenshot injects an inline stylesheet, which our CSP
// refuses (checked: no error before the screenshot, one right after). Errors
// raised while the screenshot is taken are therefore not counted.
async function shoot(page, problems, path) {
  const before = problems.length;
  await page.screenshot({ path, caret: 'initial' });
  await page.waitForTimeout(150);
  const during = problems.splice(before);
  // Drop only WebKit's refusal of that inline stylesheet; anything else stays (review 07, R5).
  problems.push(...during.filter((p) => !/stylesheet|style-src/.test(p)));
}

const fine = (route, body = SAMPLE) => route.fulfill({ status: 200, body: JSON.stringify(body), headers: OURS });

async function layoutFits(page) {
  return page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('.s-screen *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1) bad.push(el.className || el.tagName);
    }
    return bad.slice(0, 5);
  });
}

for (const name of WANTED) {
  const type = ENGINES[name];
  if (!type) throw new Error(`unknown engine ${name}`);
  const browser = await type.launch();
  for (const size of [{ width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
    const tag = `${name} ${size.width}x${size.height}`;
    const { context, page, problems, seen } = await open(browser, size, (r) => fine(r));
    await page.getByText('RECORD', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(600);
    check((await page.evaluate(() => location.hash)) === '', `${tag}: #k= is gone from the address`);
    check(seen.key === KEY, `${tag}: X-Display-Key sent`);
    check(await page.evaluate(() => [...document.images].filter((i) => i.offsetParent).every((i) => i.complete && i.naturalWidth > 0)), `${tag}: every visible picture loaded`);
    const over = await layoutFits(page);
    check(over.length === 0, `${tag}: nothing outside the screen (tower) ${over.join(', ')}`);
    check(await page.getByText('+26 more').isVisible(), `${tag}: at most 12 on the tower, "+26 more"`);
    await shoot(page, problems, `${out}/${name}-${size.width}x${size.height}-tower.png`);
    await page.getByText('Top recruiters').waitFor({ state: 'visible', timeout: 9000 }); // the tower is on for 7 s
    await page.waitForTimeout(300);
    const over2 = await layoutFits(page);
    check(over2.length === 0, `${tag}: nothing outside the screen (leaderboard) ${over2.join(', ')}`);
    await shoot(page, problems, `${out}/${name}-${size.width}x${size.height}-table.png`);
    check(problems.length === 0, `${tag}: no console error, CSP violation, page error or failed file ${problems.join(' | ')}`);
    await context.close();
  }

  // Criterion 3, quiet hall: a new row is on the table and lit within 3 s.
  {
    let body = SAMPLE;
    const { context, page, problems } = await open(browser, { width: 1024, height: 768 }, (r) => fine(r, body));
    await page.getByText('RECORD', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(1500); // the tower is on
    const t0 = Date.now();
    body = { ...SAMPLE, v: SAMPLE.v + 1, table: [...SAMPLE.table.slice(0, 7), { rank: 8, nick: 'Newbie', height: 401, verify: 'replay' }] };
    await page.locator('.s-tr.lit', { hasText: 'Newbie' }).waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    const took = Date.now() - t0;
    check(took < 3000, `${name}: criterion 3, a new row lit on the table in ${took} ms`);

    // Criterion 4: the server goes away (502 HTML) and comes back; nothing is touched.
    let down = true;
    await page.unroute(`${ORIGIN}/api/tablet`).catch(() => {});
    body = SAMPLE;
    await page.route(`${ORIGIN}/api/tablet`, (r) => (down ? r.fulfill({ status: 502, body: '<html>Bad gateway</html>', headers: { 'Content-Type': 'text/html' } }) : fine(r, body)));
    const offline = page.getByText('offline — showing last data');
    await offline.waitFor({ state: 'visible', timeout: 4000 });
    check((await page.locator('.s-screen').isVisible()) && !(await page.locator('.c-screen').isVisible()), `${name}: while offline the last picture stays`);
    down = false;
    await offline.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
    check(!(await offline.isVisible()), `${name}: criterion 4, back without a touch`);
    check(problems.filter((p) => !p.includes('502')).length === 0, `${name}: no errors through the outage ${problems.join(' | ')}`);
    await context.close();
  }

  // Task 10: the link is revoked after a good picture. A 401 leaves only
  // "Display key not valid", and nothing of the old picture stays in the page.
  {
    let revoked = false;
    const refused = (route) => route.fulfill({ status: 401, body: JSON.stringify({ error: 'unauthorized', message: 'x' }), headers: OURS });
    const { context, page, problems } = await open(browser, { width: 1024, height: 768 }, (r) => (revoked ? refused(r) : fine(r)));
    await page.getByText('RECORD', { exact: true }).waitFor({ timeout: 5000 });
    revoked = true;
    await page.getByText('Display key not valid').waitFor({ timeout: 4000 });
    check(!(await page.locator('.s-screen').isVisible()) && (await page.locator('.c-screen').isVisible()), `${name}: 401 after a picture shows only the key screen`);
    check(await page.evaluate(() => !document.body.textContent.includes('Mika') && !document.body.textContent.includes('Hakaton 2026')), `${name}: 401 leaves nothing of the old picture in the page`);
    check(!(await page.getByText('offline — showing last data').isVisible()), `${name}: 401 is not shown as offline`);
    check(problems.filter((p) => !p.includes('401')).length === 0, `${name}: no errors after a 401 ${problems.join(' | ')}`);
    await context.close();
  }

  // I8: markup in every text field from the server stays text.
  {
    const bad = '<img src=x onerror=alert(1)>';
    const evil = {
      ...SAMPLE,
      event: { name: bad, prizes: bad },
      tower: [{ nick: bad, height: 300 }],
      table: [{ rank: 1, nick: bad, height: 900, verify: 'bounds' }],
      recruiters: [{ rank: 1, nick: bad, count: 2 }],
      record: { nick: bad, height: 900, verify: 'bounds' },
    };
    const { context, page, problems } = await open(browser, { width: 1024, height: 768 }, (r) => fine(r, evil));
    await page.getByText('RECORD', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(8000); // both views: the tower 7 s, then the table
    check((await page.locator('img[src="x"]').count()) === 0, `${name}: I8, no element made from a nick`);
    check(problems.length === 0, `${name}: I8, no dialog or error ${problems.join(' | ')}`);
    await context.close();
  }
  await browser.close();
}

console.log(failures.length === 0 ? '\nALL PASSED' : `\n${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
