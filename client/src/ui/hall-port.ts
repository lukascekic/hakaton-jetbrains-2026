// The hall layer as the phone screens see it: revive after a fall, the frozen
// run after a refresh, the recruit's mission, the booth code.
//
// Until task 06 is in main this file is a stand-in with the same signatures as
// client/src/hall/index.ts on its branch: nobody is revived, nothing is frozen,
// there is no mission and no booth screen. The rest of client/src/ui and
// main.ts import the hall only from here. When task 06 merges, the whole body
// becomes one line:
//
//   export * from '../hall';
import type { RoundConfig, RoundDescriptor } from '@hakaton/contract';
import type { Input } from '@hakaton/sim';

export interface Fall {
  runId: string;
  round: RoundDescriptor;
  config: RoundConfig;
  inputs: readonly Input[];
  fellAtStep: number;
  height: number;
}

export type FallResult = { kind: 'end' } | { kind: 'continue'; permit: { kind: 'revive'; id: string } };

export interface Mission {
  forNick: string;
  /** After 900 steps of the recruit's own round. */
  report: (round: RoundDescriptor, inputs: readonly Input[], steps: number) => Promise<'ready' | 'not_alive' | 'failed'>;
}

export type BoothResult =
  | { kind: 'banked'; onTable: boolean }
  | { kind: 'wrong'; attemptsLeft: number }
  | { kind: 'wait'; seconds: number }
  | { kind: 'closed'; message: string }
  | { kind: 'offline' };

/** The player fell: the fall screen in `host`, then what the game does next. */
export async function onFall(_fall: Fall, _host: HTMLElement): Promise<FallResult> {
  return { kind: 'end' };
}

/** On page load: the newest run still waiting for its revive. */
export function frozenRun(): (Fall & { reviveId: string }) | null {
  return null;
}

/** Gives up on a frozen run. */
export function dropFrozen(_runId: string): void {
  // nothing is kept
}

/** On page load with ?r={reviveId}: this phone answers the call. */
export async function recruitMission(): Promise<Mission | null> {
  return null;
}

/** After a run accepted with why "needs_bank": the code screen in `host`. */
export function offerBank(_response: { runId: string; why: string | null }, _host: HTMLElement): Promise<BoothResult | null> {
  return Promise.resolve(null);
}
