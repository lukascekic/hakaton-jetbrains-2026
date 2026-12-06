// /check (order 04-1): replays the golden recorded run built into the page and
// shows its hashes next to the expected ones. Used to check Safari on the Mac
// mini and the MacBook against the server's replay.
import { SIM_VERSION, type Input } from '@hakaton/sim';
import goldenJson from '../../sim/test/golden.json';
import { measure, type Golden } from '../../sim/test/golden';

const golden = goldenJson as unknown as Golden;
const out = document.getElementById('out')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.style.cssText = css;
  e.textContent = text;
  return e;
}

function run(): void {
  const t0 = performance.now();
  const m = measure(golden.round, golden.shape, golden.config, golden.inputs as Input[], golden.steps);
  const ms = Math.round(performance.now() - t0);

  const rows: [string, string, string][] = golden.checkpoints.map((c, i) => [`korak ${c.step}`, c.hash, m.checkpoints[i]?.hash ?? '-']);
  rows.push([`pre sudara, korak ${golden.landing.step}`, golden.landing.before, m.landing?.before ?? '-']);
  rows.push([`posle sudara, korak ${golden.landing.step}`, golden.landing.after, m.landing?.after ?? '-']);
  rows.push(['visina', String(golden.result.height), String(m.result.height)]);
  rows.push(['kraj', golden.result.hash, m.result.hash]);
  const same = golden.simVersion === SIM_VERSION && rows.every(([, want, got]) => want === got);

  const verdict = el('p', `margin:0 0 8px;font:700 64px/1.1 system-ui,sans-serif;color:${same ? '#2e7d32' : '#c62828'}`, same ? 'isto' : 'RAZLIKUJE SE');
  const final = el('p', 'margin:0 0 20px;font:600 22px/1.4 monospace', `otisak ${m.result.hash} · očekivano ${golden.result.hash}`);
  const table = el('table', 'border-collapse:collapse;font:14px/1.6 monospace');
  const head = el('tr', '');
  for (const h of ['', 'očekivano', 'ovde']) head.append(el('th', 'text-align:left;padding:2px 12px 2px 0', h));
  table.append(head);
  for (const [name, want, got] of rows) {
    const tr = el('tr', want === got ? '' : 'color:#c62828;font-weight:700');
    tr.append(el('td', 'padding:2px 12px 2px 0', name), el('td', 'padding:2px 12px 2px 0', want), el('td', 'padding:2px 12px 2px 0', got));
    table.append(tr);
  }
  const meta = el('p', 'margin:20px 0 0;font:13px/1.5 monospace;opacity:0.75',
    `simulacija ${SIM_VERSION}, zapis ${golden.simVersion} · seme ${golden.round.seed} · ${golden.steps} koraka, ${golden.inputs.length} poteza · ${ms} ms · ${navigator.userAgent}`);
  out.replaceChildren(verdict, final, table, meta);
}

try {
  run();
} catch (e) {
  out.replaceChildren(el('p', 'font:700 48px/1.1 system-ui,sans-serif;color:#c62828', 'RAZLIKUJE SE'), el('pre', '', String(e)));
}
