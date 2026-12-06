// Order 05-3, by hand (not in npm test): from the tap on PLAY AGAIN to the
// first possible move of the next round is under 1 s, without a page load.
//
//   npm run build
//   PORT=8137 DATA_DIR=<scratch dir> node server/dist/main.mjs
//   node client/test/e2e/play-again.mjs --base http://localhost:8137 [--headed]
//
// The script opens the game in a phone-sized Chromium, taps PLAY, steers hard
// to one side until Kodee falls (a revive, when the hall offers one, is
// declined by waiting it out), and on the end screen taps PLAY AGAIN after the
// 500 ms tap guard. "First possible move" is the moment the new game's canvas
// is in the page and the end screen is gone: the thumb listens from then on.
// It also checks that the page did not load again and that the run reached
// the server (the end screen shows a state other than "sending").
import { chromium, devices } from '@playwright/test';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = arg('--base', 'http://localhost:8080').replace(/\/+$/, '');
const headed = args.includes('--headed');
/** How long one round may take before the script gives up on reaching the end screen. */
const ROUND_TIMEOUT_MS = Number(arg('--round-timeout', '180000'));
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

await page.goto(`${base}/`);
await page.locator('[data-screen="start"] [data-act="play"]').waitFor({ timeout: 15000 });
check(await page.title() === 'Kodee Jump', 'the page is called Kodee Jump');
check(await page.locator('html').getAttribute('lang') === 'en', 'the page is in English');
await page.locator('[data-act="play"]').tap();
await page.locator('canvas').first().waitFor({ timeout: 5000 });

/** Drags in the lower half of the canvas to the left, again and again, until the end screen shows. */
async function fallOff() {
  const box = await page.locator('canvas').last().boundingBox();
  const y = box.y + box.height * 0.8;
  const x = box.x + box.width * 0.5;
  const until = Date.now() + ROUND_TIMEOUT_MS;
  while (Date.now() < until) {
    if (await page.locator('[data-screen="end"]').count() > 0) return true;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - box.width * 0.45, y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  }
  return false;
}

check(await fallOff(), 'the first round ends and the end screen shows');
const loadsBefore = loads;
await page.waitForFunction(() => {
  const s = document.querySelector('[data-role="state"]');
  return s !== null && !s.classList.contains('wait');
}, null, { timeout: 15000 }).then(() => check(true, 'the run reached the server'), () => check(false, 'the run reached the server'));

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
