// One round on the phone, from the first step to the run being sent (order
// 05-3): the fall goes to the hall once, a revive continues the same run, and
// the run is sent with the runId it had from the start. No DOM here: the game,
// the hall and the network come in as RoundDeps, so tests run it with fakes.
import { INPUT_CONTINUE, type Pack, type RoundConfig, type RoundDescriptor } from '@hakaton/contract';
import { shapeOf, type Input, type View } from '@hakaton/sim';
import type { GameEnd, GameSetup } from '../game/game';
import type { FinishedRun, RunState } from '../net';
import type { Fall, FallResult, Mission } from './hall-port';

/** The recruit plays this many steps (15 s) before the fallen player is revived (ugovor, section 6). */
export const MISSION_STEPS = 900;

export type Permit = { kind: 'revive'; id: string };

// until order 05-2 merges: GameSetup in client/src/game does not have pack,
// resume, reserveInputs and onFrame yet. After the merge this is GameSetup.
export type GameSetupNext = GameSetup & {
  pack: Pack;
  resume?: { inputs: readonly Input[]; steps: number };
  reserveInputs?: number;
  onFrame?: (v: View) => void;
};
export type StartGame = (host: HTMLElement, setup: GameSetupNext, onEnd: (end: GameEnd) => void) => () => void;

export interface RoundPlan {
  /** Made when the round starts; the same id goes to the hall and to the server. */
  runId: string;
  round: RoundDescriptor;
  config: RoundConfig;
  pack: Pack;
  /** A frozen run that was revived after a page load: go on from here; its one continue is spent. */
  resume?: { inputs: readonly Input[]; steps: number; permit: Permit };
  /** This phone answered a revive call: report after MISSION_STEPS live steps. */
  mission?: Mission | null;
}

export interface RoundDeps {
  startGame: StartGame;
  /** The hall's fall screen; main.ts gives it a layer of its own above the game. */
  onFall: (fall: Fall) => Promise<FallResult>;
  submitRun: (run: FinishedRun) => RunState;
  reportPosition: (height: number) => void;
  /** What the server said to the recruit's report. */
  onMission?: (outcome: 'ready' | 'not_alive' | 'failed') => void;
}

export interface RoundDone {
  runId: string;
  end: GameEnd;
  /** The first state of the sent run; later states come through onRunState. */
  first: RunState;
}

/** The CONTINUE the phone adds at the fall step, and where the restored run goes on (ugovor, section 6). */
export function continueFrom(inputs: readonly Input[], fellAtStep: number): { inputs: Input[]; steps: number } {
  return { inputs: [...inputs, [fellAtStep, INPUT_CONTINUE, 0]], steps: fellAtStep + 1 };
}

/** Keeps the finished run and starts sending it, under the id the round had from the start. */
export function sendRun(plan: RoundPlan, end: GameEnd, permit: Permit | undefined, submitRun: RoundDeps['submitRun']): RunState {
  return submitRun({
    round: plan.round,
    steps: end.steps,
    inputs: end.inputs,
    claim: { height: end.result.height, hash: end.result.hash },
    runId: plan.runId,
    ...(permit ? { permit } : {}),
  });
}

/**
 * Plays the round in host and calls onDone once, after the run was handed to
 * the network. Returns a function that removes the game from the page.
 */
export function runRound(host: HTMLElement, plan: RoundPlan, deps: RoundDeps, onDone: (done: RoundDone) => void): () => void {
  const shape = shapeOf(plan.pack);
  let permit: Permit | undefined = plan.resume?.permit;
  /** One continue per round (dizajn, section 1): true until the first fall, when revives are on. */
  let mayRevive = plan.config.reviveEnabled && plan.resume === undefined;
  let missionSent = false;
  let removed = false;
  let removeGame: () => void = () => undefined;

  const reportMission = (inputs: readonly Input[]): void => {
    if (!plan.mission || missionSent) return;
    missionSent = true;
    const before = inputs.filter((x) => x[0] < MISSION_STEPS);
    void plan.mission.report(plan.round, before, MISSION_STEPS).catch(() => 'failed' as const).then((outcome) => deps.onMission?.(outcome));
  };

  // until order 05-2 merges: onFrame gets only the view. If the game also hands
  // over its inputs so far, the recruit reports at step 900 sharp; without them
  // the report waits for the end of the recruit's round (see finish).
  const onFrame = (v: View, inputs?: readonly Input[]): void => {
    deps.reportPosition(v.height);
    if (inputs !== undefined && v.alive && v.step >= MISSION_STEPS) reportMission(inputs);
  };

  const start = (resume?: { inputs: readonly Input[]; steps: number }): void => {
    const removeOld = removeGame;
    removeGame = deps.startGame(host, {
      round: plan.round,
      shape,
      config: plan.config.sim,
      pack: plan.pack,
      ...(resume ? { resume: { inputs: resume.inputs, steps: resume.steps } } : {}),
      // One input slot stays free while a CONTINUE may still come.
      ...(mayRevive ? { reserveInputs: 1 } : {}),
      onFrame,
    }, onEnd);
    removeOld();
  };

  const finish = (end: GameEnd): void => {
    const fellAt = end.result.fellAtStep;
    if (end.steps >= MISSION_STEPS && (fellAt === null || fellAt >= MISSION_STEPS)) reportMission(end.inputs);
    onDone({ runId: plan.runId, end, first: sendRun(plan, end, permit, deps.submitRun) });
  };

  const onEnd = (end: GameEnd): void => {
    if (removed) return;
    if (end.end !== 'fell' || !mayRevive) {
      finish(end);
      return;
    }
    // The first fall of the round, with revives on: the hall decides.
    mayRevive = false;
    const fellAtStep = end.result.fellAtStep ?? end.steps - 1;
    const fall: Fall = { runId: plan.runId, round: plan.round, config: plan.config, inputs: end.inputs, fellAtStep, height: end.result.height };
    void deps.onFall(fall).catch((): FallResult => ({ kind: 'end' })).then((next) => {
      if (removed) return;
      if (next.kind === 'continue') {
        permit = next.permit;
        start(continueFrom(end.inputs, fellAtStep));
      } else {
        finish(end);
      }
    });
  };

  start(plan.resume);
  return () => {
    removed = true;
    removeGame();
  };
}
