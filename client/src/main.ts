// Phone entry (order 04-1): identity, round, start screen, game, end screen.
// A finished run goes to client/src/net through submitRun; the end screen
// follows its state through onRunState.
import { shapeOf, SIM_VERSION } from '@hakaton/sim';
import { startGame } from './game/game';
import { initNet, loadRound, onRunState, submitRun, type RoundInfo, type RunState } from './net';
import { showEnd, showMessage, showStart, type EndScreen } from './ui/screens';
import { reloadsAfter } from './ui/texts';

const app = document.getElementById('app')!;
/** How long "Igra je ažurirana…" stays before the page loads again. */
const RELOAD_AFTER_MS = 3000;

let endScreen: { runId: string; screen: EndScreen } | null = null;
let reloadTimer: number | null = null;

function reloadSoon(): void {
  if (reloadTimer === null) reloadTimer = window.setTimeout(() => location.reload(), RELOAD_AFTER_MS);
}

/** The newest state of each run sent from this page, also when no end screen shows it yet. */
const latest = new Map<string, RunState>();

function showRunState(s: RunState): void {
  latest.set(s.runId, s);
  if (endScreen === null || endScreen.runId !== s.runId) return;
  endScreen.screen.setState(s);
  if (reloadsAfter(s)) reloadSoon();
}

async function fetchRound(): Promise<RoundInfo | null> {
  try {
    return await loadRound();
  } catch {
    return null;
  }
}

/**
 * Contract, section 3: a round of another sim version reloads the page before
 * the run. The ?sim= mark stops a reload loop when the new page is still old.
 */
function versionOk(info: RoundInfo): boolean {
  if (info.round.simVersion === SIM_VERSION) return true;
  const url = new URL(location.href);
  const want = String(info.round.simVersion);
  if (url.searchParams.get('sim') === want) {
    showMessage(app, 'Igra se ažurira. Osveži stranicu za minut.', () => location.reload());
    return false;
  }
  url.searchParams.set('sim', want);
  location.replace(url.href);
  return false;
}

function noRound(): void {
  showMessage(app, 'Nema veze sa serverom. Dodirni da pokušaš ponovo.', () => location.reload());
}

function play(info: RoundInfo): void {
  const setup = { round: info.round, shape: shapeOf(info.pack), config: info.config.sim };
  const removeGame = startGame(app, setup, (end) => {
    const first = submitRun({
      round: info.round,
      steps: end.steps,
      inputs: end.inputs,
      claim: { height: end.result.height, hash: end.result.hash },
    });
    const next = fetchRound();
    const screen = showEnd(app, end.result.height, first, () => {
      endScreen = null;
      if (reloadTimer !== null) {
        location.reload();
        return;
      }
      void next.then((info2) => {
        removeGame();
        if (info2 === null) noRound();
        else if (versionOk(info2)) play(info2);
      });
    });
    endScreen = { runId: first.runId, screen };
    const known = latest.get(first.runId);
    if (known !== undefined && known !== first) showRunState(known);
    else if (reloadsAfter(first)) reloadSoon();
  });
}

async function boot(): Promise<void> {
  await initNet();
  onRunState(showRunState);
  const info = await fetchRound();
  if (info === null) {
    noRound();
    return;
  }
  if (!versionOk(info)) return;
  showStart(app, () => play(info));
}

void boot();
