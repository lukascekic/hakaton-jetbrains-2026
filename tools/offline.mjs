// Criterion 6 of task 06: a game page opened once still opens without a
// network, and the service worker is an add-on (I7).
//
//   node tools/offline.mjs --base http://localhost:8080
//
// Needs a built server (npm run build, then npm run serve). Service workers
// need https or localhost, so use localhost here, not 127.0.0.1.
//
// For each engine (Chromium, WebKit), in a fresh profile:
//  1. one visit to / and nothing else, then wait until the worker controls a page;
//  2. the network goes off, the page reloads: the game page must open from the
//     cache, and its script must run (the page is not the browser's error page);
//  3. the network comes back, the page reloads: it comes from the network again;
//  4. the same first visit with service workers blocked: the page still opens
//     while the network is on (I7).
import { chromium, webkit } from '@playwright/test';

const args = process.argv.slice(2);
const base = (args.includes('--base') ? args[args.indexOf('--base') + 1] : 'http://localhost:8080').replace(/\/+$/, '');

const failures = [];
const check = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures.push(text);
};

/** True when the game's own script ran: main.ts fills #app. */
const gameRan = (page) => page.waitForFunction(() => (document.getElementById('app')?.childElementCount ?? 0) > 0, null, { timeout: 8000 })
  .then(() => true, () => false);

for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${base}/`);
    check(await gameRan(page), `${name}: first visit opens the game`);

    const controlled = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'no service worker in this browser';
      // ready never resolves without a registration, so it races a timeout.
      const ready = await Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((ok) => setTimeout(() => ok(false), 5000))]);
      if (!ready) return 'no worker registered';
      if (!navigator.serviceWorker.controller) {
        await new Promise((ok) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => ok(), { once: true });
          setTimeout(ok, 5000);
        });
      }
      return navigator.serviceWorker.controller ? 'controlled' : 'not controlled';
    });
    check(controlled === 'controlled', `${name}: the worker controls the page after one visit (${controlled})`);

    await context.setOffline(true);
    let offlineOk = false;
    try {
      await page.reload({ waitUntil: 'load', timeout: 8000 });
      offlineOk = await gameRan(page);
    } catch (err) {
      console.log(`      ${name}: reload without network: ${err.message.split('\n')[0]}`);
    }
    check(offlineOk, `${name}: without a network, a reload opens the game from the cache`);

    await context.setOffline(false);
    await page.reload({ waitUntil: 'load' });
    check(await gameRan(page), `${name}: with the network back, the page opens`);
    await context.close();

    const plain = await browser.newContext({ serviceWorkers: 'block' });
    const p2 = await plain.newPage();
    await p2.goto(`${base}/`);
    check(await gameRan(p2), `${name}: with service workers blocked, the game still opens (I7)`);
    await plain.close();
  } finally {
    await browser.close();
  }
}

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
