// Order 05-3, by hand (not in npm test): from the tap on PLAY AGAIN to the
// first possible move of the next round is under 1 s, without a page load.
//
//   npm run build
//   PORT=8137 DATA_DIR=<scratch dir> node server/dist/main.mjs
//   node client/test/e2e/play-again.mjs --base http://localhost:8137 [--headed] [--shots <dir>]
//
// The script opens the game in a phone-sized Chromium, taps PLAY, lets the
// round run to its step limit on a fake clock (see runToLimit), and on the end
// screen taps PLAY AGAIN after the 500 ms tap guard. "First possible move" is the moment the new game's canvas
// is in the page and the end screen is gone: the thumb listens from then on.
// It also checks that the page did not load again and that the run reached
// the server (the end screen shows a state other than "sending").
import { chromium, devices } from '@playwright/test';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = arg('--base', 'http://localhost:8080').replace(/\/+$/, '');
const headed = args.includes('--headed');
/** --shots <dir>: screenshots of the entry and end screens go there. */
const shots = arg('--shots', null);
const LIMIT_MS = 1000;

const failures = [];
const check = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures.push(text);
};

const browser = await chromium.launch({ headless: !headed });
const context = await browser.newContext({ ...devices['Pixel 7'] });
const page = await context.newPage();
let loads = 0;
page.on('load', () => { loads += 1; });
// The clock flows at real speed until runToLimit pushes it ahead; the < 1 s is measured on it at real speed.
await page.clock.install();

await page.goto(`${base}/`);
await page.locator('[data-screen="start"] [data-act="play"]').waitFor({ timeout: 15000 });
if (shots) await page.screenshot({ path: `${shots}/entry.png` });
check(await page.title() === 'Kodee Jump', 'the page is called Kodee Jump');
check(await page.locator('html').getAttribute('lang') === 'en', 'the page is in English');
await page.locator('[data-act="play"]').tap();
await page.locator('canvas').first().waitFor({ timeout: 5000 });

/**
 * Ends the first round without playing it: the page's clock is fake (only for
 * this script), so the round runs to its step limit (36000 steps, 10 min of
 * game time) in seconds. Kodee keeps bouncing on the start platform, which
 * spans the whole width, so there is no fall and no hall screen; the run is
 * sent as a normal run that stopped at the limit.
 */
async function runToLimit() {
  for (let minute = 0; minute < 12; minute += 1) {
    if (await page.locator('[data-screen="end"]').count() > 0) return true;
    await page.clock.runFor(60000);
  }
  return await page.locator('[data-screen="end"]').count() > 0;
}

check(await runToLimit(), 'the first round ends and the end screen shows');
const loadsBefore = loads;
await page.waitForFunction(() => {
  const s = document.querySelector('[data-role="state"]');
  return s !== null && !s.classList.contains('wait');
}, null, { timeout: 15000 }).then(() => check(true, 'the run reached the server'), () => check(false, 'the run reached the server'));

if (shots) await page.screenshot({ path: `${shots}/end.png` });
// The end screen ignores taps in its first 500 ms (the thumb may still be on the glass).
await page.waitForTimeout(700);
await page.evaluate(() => {
  const w = window;
  w.__again = { tap: 0, ready: 0 };
  const before = new Set(document.querySelectorAll('canvas'));
  document.addEventListener('pointerdown', () => { if (w.__again.tap === 0) w.__again.tap = performance.now(); }, { capture: true });
  const seen = () => {
    const fresh = [...document.querySelectorAll('canvas')].some((c) => !before.has(c));
    if (fresh && document.querySelector('[data-screen="end"]') === null && w.__again.ready === 0) w.__again.ready = performance.now();
  };
  new MutationObserver(seen).observe(document.body, { childList: true, subtree: true });
});
await page.locator('[data-act="again"]').tap();
await page.waitForFunction(() => window.__again.ready > 0, null, { timeout: 5000 }).catch(() => undefined);
const t = await page.evaluate(() => window.__again);
const ms = t.ready > 0 ? Math.round(t.ready - t.tap) : Infinity;
check(ms < LIMIT_MS, `PLAY AGAIN to the first possible move: ${ms} ms (limit ${LIMIT_MS} ms)`);
check(loads === loadsBefore, 'PLAY AGAIN did not load the page again');

await browser.close();
console.log(failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
