// Phone entry. Phase 0 skeleton: shows that the page loaded and that our
// server answers with the contract headers. Order 04-1 owns this file in
// task 04 and replaces it with: start screen, game, end screen.
import { HEADER_CONTRACT_VERSION } from '@hakaton/contract';
import { initNet } from './net';

const app = document.getElementById('app')!;

async function boot(): Promise<void> {
  const me = await initNet();
  let server = 'nema odgovora';
  try {
    const res = await fetch('/healthz', { cache: 'no-store' });
    const contract = res.headers.get(HEADER_CONTRACT_VERSION);
    const body = (await res.json()) as { commit?: string };
    server = contract ? `ugovor ${contract}, verzija ${body.commit}` : 'odgovor nije od našeg servera';
  } catch {
    // stays "nema odgovora"
  }
  const p = document.createElement('p');
  p.style.cssText = 'padding:24px;font:16px/1.5 monospace';
  p.textContent = `Kostur radi. Igrač ${me.nick}. Server: ${server}.`;
  app.replaceChildren(p);
}

void boot();
