// Phone entry (orders 04-1 and 05-3): identity, round, entry screen, the round
// with its one revive (ui/round.ts), the end-of-round screen, PLAY AGAIN
// without a page load. A finished run goes to client/src/net through
// submitRun; the end screen follows its state through onRunState. The hall
// (revive, frozen run, recruit, booth code) is reached only through
// ui/hall-port.ts.
import type { RoundConfig, RoundDescriptor } from '@hakaton/contract';
import { replay, restore, shapeOf, SIM_VERSION, view, type GateLogEntry, type Input } from '@hakaton/sim';
import { startGame } from './game/game';
import { changeNick, initNet, loadRound, onRunState, reportPosition, submitRun, type RoundInfo, type RunState } from './net';
import { dropFrozen, frozenRun, offerBank, onFall, recruitMission, type Fall, type FallResult, type Mission } from './ui/hall-port';
import { pickLesson } from './ui/lesson';
import { continueFrom, runRound, type RoundPlan, type StartGame } from './ui/round';
import { showEnd, showMessage, showStart, showToast, type EndScreen } from './ui/screens';
import { MESSAGES, missionLine, reloadsAfter } from './ui/texts';

const app = document.getElementById('app')!;
/** How long "The game was updated…" stays before the page loads again. */
const RELOAD_AFTER_MS = 3000;

const game: StartGame = startGame;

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
    showMessage(app, MESSAGES.updating, () => location.reload());
    return false;
  }
  url.searchParams.set('sim', want);
  location.replace(url.href);
  return false;
}

function noRound(): void {
  showMessage(app, MESSAGES.noServer, () => location.reload());
}

/** A hall screen gets a layer of its own above everything: the hall empties its host when it is done. */
async function inHallLayer<T>(fn: (layer: HTMLElement) => Promise<T>): Promise<T> {
  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;inset:0;z-index:20';
  app.append(layer);
  try {
    return await fn(layer);
  } finally {
    layer.remove();
  }
}

/** Every gate row passed in the run, replayed from its inputs (the game does not hand its views over). */
function gateLogOf(info: RoundInfo, round: RoundDescriptor, config: RoundConfig, inputs: readonly Input[], steps: number): readonly GateLogEntry[] {
  try {
    return view(restore(round, shapeOf(info.pack), config.sim, inputs, steps)).gateLog;
  } catch {
    return [];
  }
}

interface Finished {
  runId: string;
  round: RoundDescriptor;
  config: RoundConfig;
  height: number;
  fell: boolean;
  inputs: readonly Input[];
  steps: number;
  first: RunState;
}

/** The end-of-round screen for a run already with the network. `removeGame` takes the old game off on PLAY AGAIN. */
function endOfRound(info: RoundInfo, run: Finished, removeGame: () => void): void {
  // The next round is read while this screen is up, so PLAY AGAIN starts at once.
  const next = fetchRound();
  const lesson = pickLesson(gateLogOf(info, run.round, run.config, run.inputs, run.steps), info.pack);
  let boothOpen = false;
  const screen = showEnd(app, { height: run.height, fell: run.fell, lesson }, run.first, {
    again: () => {
      endScreen = null;
      if (reloadTimer !== null) {
        location.reload();
        return;
      }
      void next.then((info2) => {
        if (info2 === null) {
          removeGame();
          screen.close();
          noRound();
          return;
        }
        if (!versionOk(info2)) return;
        // The new game goes in under the end screen first, then the old one leaves.
        startRound(info2, null);
        removeGame();
        screen.close();
      });
    },
    booth: (response) => {
      if (boothOpen) return;
      boothOpen = true;
      void inHallLayer((layer) => offerBank(response, layer)).catch(() => null).then((r) => {
        boothOpen = false;
        if (r?.kind === 'banked') screen.setBanked(r.onTable);
      });
    },
  });
  endScreen = { runId: run.runId, screen };
  const known = latest.get(run.runId);
  if (known !== undefined && known !== run.first) showRunState(known);
  else if (reloadsAfter(run.first)) reloadSoon();
}

/**
 * One round. `mission`: this phone answered a revive call and reports after
 * 15 s. `restored`: a frozen run that the hall revived after a page load.
 */
function startRound(info: RoundInfo, mission: Mission | null, restored?: { fall: Fall; permit: { kind: 'revive'; id: string } }): void {
  const plan: RoundPlan = restored
    ? {
      runId: restored.fall.runId, round: restored.fall.round, config: restored.fall.config, pack: info.pack,
      resume: { ...continueFrom(restored.fall.inputs, restored.fall.fellAtStep), permit: restored.permit },
    }
    : { runId: crypto.randomUUID(), round: info.round, config: info.config, pack: info.pack, mission };
  const removeGame = runRound(app, plan, {
    startGame: game,
    onFall: (fall) => inHallLayer((layer) => onFall(fall, layer)),
    submitRun,
    reportPosition,
    ...(mission ? { onMission: (outcome) => showToast(app, missionLine(outcome, mission.forNick)) } : {}),
  }, (d) => {
    endOfRound(info, {
      runId: d.runId, round: plan.round, config: plan.config, height: d.end.result.height,
      fell: d.end.end === 'fell', inputs: d.end.inputs, steps: d.end.steps, first: d.first,
    }, () => removeGame());
  });
}

/**
 * A run frozen while it waited for a revive, found at page load: the hall goes
 * on waiting under the same reviveId. The record carries its own pack (task 06);
 * when the phone no longer has it, the current round's pack serves only if it
 * is the same pack. Otherwise, or for another sim version, the run is dropped.
 * Returns true when the frozen run took the screen.
 */
async function resumeFrozen(current: RoundInfo): Promise<boolean> {
  const frozen = frozenRun();
  if (frozen === null) return false;
  const pack = frozen.pack ?? (frozen.round.packHash === current.round.packHash ? current.pack : null);
  if (pack === null || frozen.round.simVersion !== SIM_VERSION) {
    dropFrozen(frozen.runId);
    return false;
  }
  // The frozen run plays and is judged with its own pack.
  const info: RoundInfo = { ...current, pack };
  const next = await inHallLayer((layer) => onFall(frozen, layer)).catch((): FallResult => ({ kind: 'end' }));
  if (next.kind === 'continue') {
    startRound(info, null, { fall: frozen, permit: next.permit });
    return true;
  }
  // No revive: the run ends where it fell and is sent as it was.
  const steps = frozen.fellAtStep + 1;
  let claim: { height: number; hash: string };
  try {
    const r = replay(frozen.round, shapeOf(pack), frozen.config.sim, frozen.inputs, steps, false);
    claim = { height: r.height, hash: r.hash };
  } catch {
    dropFrozen(frozen.runId);
    return false;
  }
  const first = submitRun({ round: frozen.round, steps, inputs: frozen.inputs, claim, runId: frozen.runId });
  endOfRound(info, {
    runId: frozen.runId, round: frozen.round, config: frozen.config, height: claim.height,
    fell: true, inputs: frozen.inputs, steps, first,
  }, () => undefined);
  return true;
}

async function boot(): Promise<void> {
  const me = await initNet();
  onRunState(showRunState);
  const [info, mission] = await Promise.all([fetchRound(), recruitMission().catch(() => null)]);
  if (info === null) {
    noRound();
    return;
  }
  if (!versionOk(info)) return;
  if (mission === null && (await resumeFrozen(info))) return;
  // loadRound may have brought the server's nickname into the identity.
  const entry = showStart(app, { nick: me.nick, reviveFor: mission?.forNick ?? null, rename: changeNick }, () => {
    startRound(info, mission);
    entry.close();
  });
}

void boot();
