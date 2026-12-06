// The simulation as the game sees it. The game talks to @hakaton/sim only
// through this port, so tests and the helper page can hand it a fake one
// (a scripted View) while order 05-1 is still filling the drawing fields.
import { createRun, restore, result, step, view, type Input, type PackShape, type Result, type RoundRef, type Run, type SimConfig, type View } from '@hakaton/sim';

export interface SimPort {
  createRun(round: RoundRef, shape: PackShape, config: SimConfig): Run;
  restore(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number): Run;
  step(run: Run, inputsForThisStep: readonly Input[]): void;
  view(run: Run): View;
  result(run: Run): Result;
}

export const realSim: SimPort = { createRun, restore, step, view, result };
