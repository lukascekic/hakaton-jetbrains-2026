// Operator panel in three real engines, without starting a server: page.route
// serves the built dist/web and plays the operator API (ugovor, section 8).
// It walks the checklist on the panel literally, by the labels on screen
// (task 07: no stopwatch, decision D). Run after `npm run build`:
//   node operator/test/e2e.mjs
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';

const ROOT = new URL('../../dist/web/', import.meta.url);
const ORIGIN = 'https://panel.test';
const OP_KEY = 'op-secret-e2e';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const OURS = { 'Content-Type': 'application/json', 'X-Contract-Version': '3' };

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

function server() {
  const s = {
    settings: { eventName: 'Hakaton 2026', prizes: 'Kodee for the hour record', difficulty: 2, packId: 'kotlin', reviveEnabled: true, bankRequired: true },
    epoch: 1,
    puts: [],
    resets: [],
    authFail: false,
    bad: false,
    hides: [],
    loseNextReset: false,
    stallPlayers: false,
    stateReads: 0,
    hidden: new Set(),
  };
  const bad = '<img src=x onerror=alert(1)>';
  s.state = () => ({
    settings: s.settings,
    packs: [{ packId: 'kotlin', title: 'Kotlin' }, { packId: 'java', title: s.bad ? bad : 'Java' }],
    tabletUrl: `${ORIGIN}/tablet/#k=display-key`,
    stats: { playersTotal: 143, runsTotal: 911, runsThisHour: 96, recruitsTotal: 31, banksThisHour: 22, mismatches: 0, notReplayed: 1, lateRuns: 2, playingNow: 12, rejectedSinceStart: 4 },
    hours: [
      { hour: 1, label: '09:00–10:00', final: true, winner: { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10', nick: s.bad ? bad : 'Mika', height: 1290 }, top: { nick: 'Mika', height: 1290, verify: 'replay' } },
      { hour: 2, label: '10:00–11:00', final: false, winner: null, top: { nick: s.bad ? bad : 'Jana', height: 900, verify: 'bounds' } },
    ],
    server: { epoch: s.epoch, simVersion: 1, contractVersion: 3, verifyMode: 'replay', startedSecAgo: 5, restarts: 1, events: 10 },
  });
  return s;
}

async function open(browser, s) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => {
    problems.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  page.on('popup', (p) => void p.close());
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective}`));
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/op/')) {
      if (s.authFail || req.headers()['authorization'] !== `Bearer ${OP_KEY}`) {
        return route.fulfill({ status: 401, body: JSON.stringify({ error: 'unauthorized', message: 'x' }), headers: OURS });
      }
      if (url.pathname === '/api/op/players') {
        if (s.stallPlayers) return; // never answered
        const players = [['p-1', s.bad ? '<img src=x onerror=alert(1)>' : 'Mika'], ['p-2', 'Troll']].map(([playerId, nick]) => ({ playerId, nick, hidden: s.hidden.has(playerId), runs: 3, best: { height: 900, verify: 'replay' }, bestReplay: 900 }));
        return route.fulfill({ status: 200, body: JSON.stringify({ players }), headers: OURS });
      }
      if (url.pathname === '/api/op/hide' && req.method() === 'POST') {
        const body = JSON.parse(req.postData() ?? '{}');
        s.hides.push(body);
        if (body.hidden) s.hidden.add(body.playerId); else s.hidden.delete(body.playerId);
        return route.fulfill({ status: 200, body: JSON.stringify(body), headers: OURS });
      }
      if (url.pathname === '/api/op/state') s.stateReads++;
      if (url.pathname === '/api/op/state') return route.fulfill({ status: 200, body: JSON.stringify(s.state()), headers: OURS });
      if (url.pathname === '/api/op/settings' && req.method() === 'PUT') {
        const body = JSON.parse(req.postData() ?? '{}');
        s.puts.push(body);
        s.settings = body.settings;
        return route.fulfill({ status: 200, body: JSON.stringify({ changeId: body.changeId, settings: s.settings, configHash: 'c40e19b2' }), headers: OURS });
      }
      if (url.pathname === '/api/op/reset' && req.method() === 'POST') {
        const body = JSON.parse(req.postData() ?? '{}');
        s.resets.push(body.changeId);
        if (!s.resets.slice(0, -1).includes(body.changeId)) s.epoch++;
        await new Promise((r) => setTimeout(r, 300));
        if (s.loseNextReset) {
          s.loseNextReset = false;
          return route.fulfill({ status: 502, body: '<html>Bad gateway</html>', headers: { 'Content-Type': 'text/html' } });
        }
        return route.fulfill({ status: 200, body: JSON.stringify({ changeId: body.changeId, status: 'reset', epoch: s.epoch }), headers: OURS });
      }
      return route.fulfill({ status: 404, body: '{}', headers: OURS });
    }
    const path = url.pathname === '/operator/' ? 'operator/index.html' : url.pathname.slice(1);
    const file = new URL(path, ROOT);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  });
  await page.goto(`${ORIGIN}/operator/`);
  return { context, page, problems };
}

for (const [name, type] of [['webkit', webkit], ['chromium', chromium], ['firefox', firefox]]) {
  const browser = await type.launch();
  {
    const s = server();
    const { context, page, problems } = await open(browser, s);
    // 1. Enter the operator key and press Connect.
    await page.getByLabel('Operator key').fill(OP_KEY);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByText('Server OK').waitFor({ timeout: 5000 });
    // 2. Press START NEW EVENT, then Confirm reset (a double click sends one command).
    await page.getByRole('button', { name: 'START NEW EVENT' }).click();
    await page.getByRole('button', { name: 'Confirm reset' }).dblclick();
    await page.getByText('New event started').waitFor({ timeout: 5000 });
    check(s.resets.length === 1 && s.epoch === 2, `${name}: checklist 2, one new event from a double click (${s.resets.length} sent)`);
    // 3. Pick the content pack and press SAVE SETTINGS.
    await page.getByLabel('Content pack').selectOption('java');
    await page.getByRole('button', { name: 'SAVE SETTINGS' }).click();
    await page.getByText('Saved.').waitFor({ timeout: 5000 });
    const put = s.puts[0];
    check(put && put.settings.packId === 'java' && Object.keys(put.settings).length === 6, `${name}: checklist 3, all six settings sent with the new pack`);
    // 4. Press Open booth screen.
    const link = page.getByRole('link', { name: 'Open booth screen' });
    const href = await link.getAttribute('href');
    check(href === `${ORIGIN}/tablet/#k=display-key`, `${name}: checklist 4, the booth screen link is there`);
    check((await link.getAttribute('rel'))?.includes('noopener') ?? false, `${name}: the link opens with noopener`);
    // 5. The awake note is on the panel.
    check(await page.getByText('caffeinate -d', { exact: false }).first().isVisible(), `${name}: checklist 5, the keep-awake note is on the panel`);
    // Hide a player found by search.
    await page.getByLabel('Search nickname').fill('tro');
    await page.locator('.op-player', { hasText: 'Troll' }).getByRole('button', { name: 'Hide' }).click();
    await page.getByText('Troll is hidden.').waitFor({ timeout: 5000 });
    check(s.hides.length === 1 && s.hides[0].playerId === 'p-2' && s.hides[0].hidden === true && typeof s.hides[0].changeId === 'string', `${name}: Hide sends one command for the player found by search`);
    check(!(await page.locator('.op-player', { hasText: 'Mika' }).isVisible()), `${name}: search filters the list`);
    // The key never leaves the header.
    const leaked = await page.evaluate((k) => location.href.includes(k) || document.body.innerText.includes(k) || [...document.querySelectorAll('a')].some((a) => a.href.includes(k)), OP_KEY);
    check(!leaked, `${name}: the operator key is not in the address, the text or a link`);
    // A read does not overwrite a field being edited.
    await page.getByLabel('Event name').fill('Edited by hand');
    await page.waitForTimeout(5600);
    check((await page.getByLabel('Event name').inputValue()) === 'Edited by hand', `${name}: a read does not overwrite a field being edited`);
    // Review 07, R4: a reset whose answer is lost; the next read shows the new event,
    // and a later START NEW EVENT starts another one with a new changeId.
    s.loseNextReset = true;
    await page.getByRole('button', { name: 'START NEW EVENT' }).click();
    await page.getByRole('button', { name: 'Confirm reset' }).click();
    await page.getByText('No answer from the server').waitFor({ timeout: 5000 });
    await page.getByText('New event started (event 3).').waitFor({ timeout: 8000 });
    check(!(await page.getByRole('button', { name: 'Confirm reset' }).isVisible()), `${name}: R4, the confirm row closes once the new event shows`);
    await page.getByRole('button', { name: 'START NEW EVENT' }).click();
    await page.getByRole('button', { name: 'Confirm reset' }).click();
    await page.getByText('New event started (event 4).').waitFor({ timeout: 5000 });
    check(s.epoch === 4 && new Set(s.resets).size === 3, `${name}: R4, the next reset is a new one (epoch ${s.epoch}, ${new Set(s.resets).size} ids)`);
    // Review 07, R2: a stalled players read does not stop the panel.
    s.stallPlayers = true;
    const reads = s.stateReads;
    await page.waitForTimeout(22_000); // new code: a read by 5 s, the stalled one ends at 13 s, the next by 18 s; old code: one read, then nothing
    check(s.stateReads >= reads + 2, `${name}: R2, reads go on after a stalled players read (${s.stateReads - reads} more)`);
    s.stallPlayers = false;
    // Markup from the server stays text.
    s.bad = true;
    await page.waitForTimeout(5600);
    check((await page.locator('img[src="x"]').count()) === 0, `${name}: I8, server text stays text`);
    // 401: reading stops and the key is asked for again.
    s.authFail = true;
    await page.waitForTimeout(5600);
    check(await page.getByText('Operator key not valid').isVisible(), `${name}: 401 asks for the key again`);
    check(!(await page.getByRole('button', { name: 'SAVE SETTINGS' }).isVisible()), `${name}: 401 hides the old controls`);
    // Review 07, R3: nothing from the session stays in the page, least of all the display key.
    check((await page.locator('a[href*="#k="]').count()) === 0 && (await page.locator('.op-player').count()) === 0, `${name}: R3, no booth link with the display key and no player list after 401`);
    check(problems.filter((p) => !p.includes('401') && !p.includes('502')).length === 0, `${name}: no console error, CSP violation or dialog ${problems.join(' | ')}`);
    await context.close();
  }
  await browser.close();
}

console.log(failures.length === 0 ? '\nALL PASSED' : `\n${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
