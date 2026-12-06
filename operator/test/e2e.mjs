// Operator panel in three real engines, without starting a server: page.route
// serves the built dist/web and plays the operator API (ugovor, section 8),
// with the Google sign-in of task 10: /api/op/login sets the HttpOnly
// op_session cookie and sends the browser back to /operator/ (or to
// /operator/#login=denied). page.route cannot answer with a redirect, so the
// stand-in answers with a page that moves on at once. The panel never sends
// an Authorization header. WebKit does not show cookies to page.route, so
// there the stand-in trusts its own session; Chromium and Firefox must send
// the cookie.
// It walks the checklist on the panel literally, by the labels on screen
// (task 07: no stopwatch, decision D). Run after `npm run build` (or
// `npx vite build`):
//   node operator/test/e2e.mjs
// E2E_BROWSERS=webkit,chromium picks the engines (default: all three).
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';

const ROOT = new URL('../../dist/web/', import.meta.url);
const ORIGIN = 'https://panel.test';
const OWNER = 'owner@example.com';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const OURS = { 'Content-Type': 'application/json', 'X-Contract-Version': '5' };
const ENGINES = { webkit, chromium, firefox };
const WANTED = (process.env.E2E_BROWSERS ?? 'webkit,chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean);

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

function server(seesCookies) {
  const s = {
    seesCookies,
    settings: { eventName: 'Hakaton 2026', prizes: 'Kodee for the hour record', difficulty: 2, packId: 'kotlin', reviveEnabled: true, bankRequired: true },
    epoch: 1,
    puts: [],
    resets: [],
    bad: false,
    hides: [],
    loseNextReset: false,
    stallPlayers: false,
    stateReads: 0,
    hidden: new Set(),
    /** The account Google says the visitor is. */
    google: OWNER,
    /** The current session token; null when nobody is signed in. */
    session: null,
    sessions: 0,
    /** Requests under /api/op that carried an Authorization header. */
    authHeaders: [],
    admins: [{ email: OWNER, owner: true }],
    links: [],
    linkCount: 0,
    adminPosts: [],
  };
  const bad = '<img src=x onerror=alert(1)>';
  s.state = () => ({
    me: { email: s.google, owner: s.google === OWNER },
    tabletLinks: s.links,
    settings: s.settings,
    packs: [{ packId: 'kotlin', title: 'Kotlin' }, { packId: 'java', title: s.bad ? bad : 'Java' }],
    tabletUrl: s.links.length > 0 ? s.links[0].url : null,
    stats: { playersTotal: 143, runsTotal: 911, runsThisHour: 96, recruitsTotal: 31, banksThisHour: 22, mismatches: 0, notReplayed: 1, lateRuns: 2, playingNow: 12, rejectedSinceStart: 4 },
    hours: [
      { hour: 1, label: '09:00–10:00', final: true, winner: { playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10', nick: s.bad ? bad : 'Mika', height: 1290 }, top: { nick: 'Mika', height: 1290, verify: 'replay' } },
      { hour: 2, label: '10:00–11:00', final: false, winner: null, top: { nick: s.bad ? bad : 'Jana', height: 900, verify: 'bounds' } },
    ],
    server: { epoch: s.epoch, simVersion: 1, contractVersion: 5, verifyMode: 'replay', startedSecAgo: 5, restarts: 1, events: 10 },
  });
  return s;
}

const reply = (route, status, body) => route.fulfill({ status, body: JSON.stringify(body), headers: OURS });

/** What the real server does after Google: a cookie, then back to the panel. */
function backTo(route, location, cookie) {
  const headers = { 'Content-Type': 'text/html' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return route.fulfill({ status: 200, body: `<meta http-equiv="refresh" content="0;url=${location}">`, headers });
}

async function api(route, s) {
  const req = route.request();
  const url = new URL(req.url());
  const headers = await req.allHeaders();
  if (headers['authorization'] !== undefined) s.authHeaders.push(url.pathname);
  if (url.pathname === '/api/op/login' && req.method() === 'GET') {
    if (!s.admins.some((a) => a.email === s.google)) return backTo(route, '/operator/#login=denied');
    s.session = `sess-${++s.sessions}`;
    return backTo(route, '/operator/', `op_session=${s.session}; Path=/api/op/; HttpOnly; Secure; SameSite=Lax`);
  }
  const cookie = headers['cookie'] ?? '';
  if (!s.session || (s.seesCookies && !cookie.split(/;\s*/).includes(`op_session=${s.session}`))) {
    return reply(route, 401, { error: 'unauthorized', message: 'x' });
  }
  const body = () => JSON.parse(req.postData() ?? '{}');
  const post = req.method() === 'POST';
  if (post && req.headers()['content-type'] !== 'application/json') return reply(route, 415, { error: 'content_type', message: 'x' });
  switch (`${req.method()} ${url.pathname}`) {
    case 'POST /api/op/logout':
      s.session = null;
      return route.fulfill({ status: 200, body: '{}', headers: { ...OURS, 'Set-Cookie': 'op_session=; Path=/api/op/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' } });
    case 'GET /api/op/state':
      s.stateReads++;
      return reply(route, 200, s.state());
    case 'GET /api/op/admins':
      return reply(route, 200, { admins: s.admins.map((a) => ({ ...a, signedIn: s.session !== null && a.email === s.google })) });
    case 'POST /api/op/admins': {
      const { email } = body();
      s.adminPosts.push(email);
      // The server's own check is stricter than the panel's: a dot after the @.
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(route, 400, { error: 'invalid', message: 'x' });
      if (!s.admins.some((a) => a.email === email)) s.admins.push({ email, owner: false });
      return reply(route, 200, { email, owner: false });
    }
    case 'POST /api/op/admins/remove': {
      const { email } = body();
      const admin = s.admins.find((a) => a.email === email);
      if (!admin) return reply(route, 404, { error: 'not_found', message: 'x' });
      if (admin.owner) return reply(route, 409, { error: 'owner', message: 'x' });
      s.admins = s.admins.filter((a) => a !== admin);
      return reply(route, 200, {});
    }
    case 'POST /api/op/links': {
      const { label } = body();
      const n = ++s.linkCount;
      const link = { id: String(n).padStart(32, '0'), label, url: `${ORIGIN}/tablet/#k=display-key-${n}` };
      s.links.unshift(link);
      return reply(route, 200, link);
    }
    case 'POST /api/op/links/revoke': {
      const { id } = body();
      if (!s.links.some((l) => l.id === id)) return reply(route, 404, { error: 'not_found', message: 'x' });
      s.links = s.links.filter((l) => l.id !== id);
      return reply(route, 200, {});
    }
    case 'GET /api/op/players': {
      if (s.stallPlayers) return; // never answered
      const players = [['p-1', s.bad ? '<img src=x onerror=alert(1)>' : 'Mika'], ['p-2', 'Troll']].map(([playerId, nick]) => ({ playerId, nick, hidden: s.hidden.has(playerId), runs: 3, best: { height: 900, verify: 'replay' }, bestReplay: 900 }));
      return reply(route, 200, { players });
    }
    case 'POST /api/op/hide': {
      const b = body();
      s.hides.push(b);
      if (b.hidden) s.hidden.add(b.playerId); else s.hidden.delete(b.playerId);
      return reply(route, 200, b);
    }
    case 'PUT /api/op/settings': {
      const b = body();
      s.puts.push(b);
      s.settings = b.settings;
      return reply(route, 200, { changeId: b.changeId, settings: s.settings, configHash: 'c40e19b2' });
    }
    case 'POST /api/op/reset': {
      const b = body();
      s.resets.push(b.changeId);
      if (!s.resets.slice(0, -1).includes(b.changeId)) s.epoch++;
      await new Promise((r) => setTimeout(r, 300));
      if (s.loseNextReset) {
        s.loseNextReset = false;
        return route.fulfill({ status: 502, body: '<html>Bad gateway</html>', headers: { 'Content-Type': 'text/html' } });
      }
      return reply(route, 200, { changeId: b.changeId, status: 'reset', epoch: s.epoch });
    }
    default:
      return reply(route, 404, { error: 'not_found', message: 'x' });
  }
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
    // An operator key stored by the panel before task 10; the panel must delete it.
    try {
      localStorage.setItem('game.opKey', 'old-operator-key');
    } catch {
      // nothing stored, nothing to delete
    }
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/op/')) return api(route, s);
    const path = url.pathname === '/operator/' ? 'operator/index.html' : url.pathname.slice(1);
    const file = new URL(path, ROOT);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  });
  await page.goto(`${ORIGIN}/operator/`);
  return { context, page, problems };
}

const noDisplayKey = async (page) => (await page.locator('a[href*="#k="]').count()) === 0
  && !(await page.evaluate(() => document.body.textContent.includes('#k=')));

for (const name of WANTED) {
  const type = ENGINES[name];
  if (!type) throw new Error(`unknown engine ${name}`);
  const browser = await type.launch();
  {
    const s = server(name !== 'webkit');
    const { context, page, problems } = await open(browser, s);
    // Signed out: one clear way in, nothing else.
    const signIn = page.getByRole('link', { name: 'Sign in with Google' });
    await signIn.waitFor({ timeout: 5000 });
    check(await page.getByText('Not signed in').isVisible(), `${name}: no session shows "Not signed in"`);
    check((await signIn.getAttribute('href')) === '/api/op/login', `${name}: the sign-in link goes to /api/op/login`);
    check(!(await page.getByRole('button', { name: 'SAVE SETTINGS' }).isVisible()), `${name}: signed out, no controls`);
    check((await page.evaluate(() => localStorage.getItem('game.opKey'))) === null, `${name}: an old stored operator key is deleted`);
    check((await page.getByLabel('Operator key').count()) === 0, `${name}: no operator key form`);

    // A Google account that is not an admin.
    s.google = 'stranger@example.com';
    await signIn.click();
    await page.getByText('That Google account is not an admin here.').waitFor({ timeout: 5000 });
    check((await page.evaluate(() => location.hash)) === '', `${name}: #login=denied is cleared from the address`);
    check(await signIn.isVisible(), `${name}: after a refused account the sign-in link is still there`);

    // 1. Press Sign in with Google and pick an admin account.
    s.google = OWNER;
    await signIn.click();
    await page.getByText('Server OK').waitFor({ timeout: 5000 });
    check(await page.locator('.op-account').getByText(OWNER).isVisible(), `${name}: checklist 1, signed in, the email is shown`);
    check(await page.getByRole('button', { name: 'Sign out' }).isVisible(), `${name}: Sign out is there`);
    check(!(await signIn.isVisible()), `${name}: signed in, no sign-in link`);
    check(!(await page.getByText('That Google account is not an admin here.').isVisible()), `${name}: the refusal note is gone after a good sign-in`);
    const cookies = await context.cookies(`${ORIGIN}/api/op/state`);
    check(cookies.some((c) => c.name === 'op_session' && c.httpOnly) && !(await page.evaluate(() => document.cookie.includes('op_session'))), `${name}: the session is an HttpOnly cookie the page cannot read`);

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

    // 4. No iPad link yet: the panel says so; New link makes one.
    const openLink = page.getByRole('link', { name: 'Open booth screen' });
    check(await page.getByText('No active iPad link — create one below').isVisible(), `${name}: checklist 4, tabletUrl null says to create a link`);
    check(!(await openLink.isVisible()), `${name}: tabletUrl null, no booth screen link`);
    await page.getByLabel('Link label').fill('Booth iPad');
    await page.getByRole('button', { name: 'New link' }).click();
    await page.locator('.op-link', { hasText: 'Booth iPad' }).waitFor({ timeout: 5000 });
    await openLink.waitFor({ timeout: 5000 });
    check((await openLink.getAttribute('href')) === `${ORIGIN}/tablet/#k=display-key-1`, `${name}: checklist 4, the new link is the booth screen link`);
    check((await openLink.getAttribute('rel'))?.includes('noopener') ?? false, `${name}: the link opens with noopener`);
    // A second link is the newest, so it becomes the booth screen link; revoking it goes back.
    await page.getByLabel('Link label').fill('Spare iPad');
    await page.getByRole('button', { name: 'New link' }).click();
    await page.locator('.op-link', { hasText: 'Spare iPad' }).waitFor({ timeout: 5000 });
    check((await page.locator('.op-link').first().textContent())?.includes('Spare iPad') ?? false, `${name}: the newest link is first`);
    check((await openLink.getAttribute('href')) === `${ORIGIN}/tablet/#k=display-key-2`, `${name}: the booth screen link follows the newest link`);
    await page.locator('.op-link', { hasText: 'Spare iPad' }).getByRole('button', { name: 'Revoke' }).click();
    await page.locator('.op-link', { hasText: 'Spare iPad' }).waitFor({ state: 'detached', timeout: 5000 });
    check(s.links.length === 1 && s.links[0].label === 'Booth iPad', `${name}: Revoke removes that link only`);
    check((await openLink.getAttribute('href')) === `${ORIGIN}/tablet/#k=display-key-1`, `${name}: after a revoke the booth screen link is the remaining one`);
    // 5. The awake note is on the panel.
    check(await page.getByText('caffeinate -d', { exact: false }).first().isVisible(), `${name}: checklist 5, the keep-awake note is on the panel`);

    // Admins: the owner has no Remove; add one, refuse a bad address, remove one.
    const ownerRow = page.locator('.op-admin', { hasText: OWNER });
    check(await ownerRow.getByText('owner', { exact: true }).isVisible(), `${name}: the owner is marked`);
    check(await ownerRow.getByText('signed in', { exact: true }).isVisible(), `${name}: the signed-in admin is marked`);
    check((await ownerRow.getByRole('button', { name: 'Remove' }).count()) === 0, `${name}: the owner has no Remove`);
    await page.getByLabel('Admin email').fill('ana@example.com');
    await page.getByRole('button', { name: 'Add' }).click();
    const anaRow = page.locator('.op-admin', { hasText: 'ana@example.com' });
    await anaRow.waitFor({ timeout: 5000 });
    check(await anaRow.getByRole('button', { name: 'Remove' }).isVisible(), `${name}: a new admin is listed with Remove`);
    check(!(await anaRow.getByText('signed in', { exact: true }).isVisible()), `${name}: a new admin is not marked signed in`);
    await page.getByLabel('Admin email').fill('not-an-email');
    await page.getByRole('button', { name: 'Add' }).click();
    check(await page.getByText('Enter a Google account email address.').isVisible() && !s.adminPosts.includes('not-an-email'), `${name}: a plainly bad address is not sent`);
    await page.getByLabel('Admin email').fill('ana@localhost');
    await page.getByRole('button', { name: 'Add' }).click();
    await page.getByText('Not added: that is not a valid email address.').waitFor({ timeout: 5000 });
    check(s.admins.length === 2, `${name}: the server's 400 invalid is shown and nothing is added`);
    await anaRow.getByRole('button', { name: 'Remove' }).click();
    await anaRow.waitFor({ state: 'detached', timeout: 5000 });
    check(s.admins.length === 1 && s.admins[0].email === OWNER, `${name}: Remove takes the admin off the list`);

    // Hide a player found by search.
    await page.getByLabel('Search nickname').fill('tro');
    await page.locator('.op-player', { hasText: 'Troll' }).getByRole('button', { name: 'Hide' }).click();
    await page.getByText('Troll is hidden.').waitFor({ timeout: 5000 });
    check(s.hides.length === 1 && s.hides[0].playerId === 'p-2' && s.hides[0].hidden === true && typeof s.hides[0].changeId === 'string', `${name}: Hide sends one command for the player found by search`);
    check(!(await page.locator('.op-player', { hasText: 'Mika' }).isVisible()), `${name}: search filters the list`);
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
    s.links[0].label = '<img src=x onerror=alert(1)>';
    await page.waitForTimeout(5600);
    check((await page.locator('img[src="x"]').count()) === 0, `${name}: I8, server text stays text`);

    // Sign out: the server ends the session and the panel shows the sign-in again.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn.waitFor({ timeout: 5000 });
    check(s.session === null, `${name}: Sign out ends the session on the server`);
    check(!(await page.getByRole('button', { name: 'SAVE SETTINGS' }).isVisible()), `${name}: signed out, the old controls are hidden`);
    check(await noDisplayKey(page), `${name}: R3, no display key in the page after Sign out`);

    // Signed in again, then the session goes away (401): back to the sign-in link.
    await signIn.click();
    await page.getByText('Server OK').waitFor({ timeout: 5000 });
    check(await page.getByRole('link', { name: 'Open booth screen' }).isVisible(), `${name}: signed in again, the booth link is back`);
    s.session = null;
    await signIn.waitFor({ timeout: 8000 });
    check(await page.getByText('Not signed in').isVisible(), `${name}: 401 shows the sign-in link`);
    check(!(await page.getByRole('button', { name: 'SAVE SETTINGS' }).isVisible()), `${name}: 401 hides the old controls`);
    // Review 07, R3: nothing from the session stays in the page, least of all a display key.
    check(await noDisplayKey(page) && (await page.locator('.op-player').count()) === 0, `${name}: R3, no display key and no lists after 401`);

    // The session is only the cookie.
    check(s.authHeaders.length === 0, `${name}: no request carried an Authorization header ${s.authHeaders.join(', ')}`);
    check(!(await page.evaluate(() => location.href.includes('#k='))), `${name}: a display key never enters the panel's own address`);
    check(problems.filter((p) => !/\b(400|401|502)\b/.test(p)).length === 0, `${name}: no console error, CSP violation or dialog ${problems.join(' | ')}`);
    await context.close();
  }
  await browser.close();
}

console.log(failures.length === 0 ? '\nALL PASSED' : `\n${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
