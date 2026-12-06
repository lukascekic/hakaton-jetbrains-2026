// Which inputs a run of this sim version may carry (ugovor, section 4; docs/dizajn.md).
// Read only for a run of the server's own sim version: a run of another
// version keeps its inputs as received and is never replayed.
//
//   MOVE (1): a target across the width, 0 .. 1023
//   POWER (2): a power number, an integer >= 0. The simulation of task 05
//              (sim version 2) knows 1, Air, and skips the others without an error.
//   CONTINUE (3): 0, at most one, and only with a revive permit (checked in run.ts)
import { INPUT_CONTINUE, INPUT_MOVE, INPUT_POWER, MOVE_MAX } from '@hakaton/contract';

export function inputsKnown(inputs: readonly (readonly number[])[], allowContinue: boolean): boolean {
  return inputs.every((input) => {
    const [, kind, value] = input as [number, number, number];
    if (kind === INPUT_MOVE) return value >= 0 && value <= MOVE_MAX;
    if (kind === INPUT_POWER) return value >= 0;
    if (kind === INPUT_CONTINUE) return allowContinue && value === 0;
    return false;
  });
}
