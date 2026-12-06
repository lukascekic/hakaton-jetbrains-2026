// The input recorder (order 04-1). No DOM: the page hands it thumb movement,
// it decides which inputs the run gets, and it is the only caller of step().
//
// - Steering is a relative thumb drag (decisions.md, task 02): moving the thumb
//   moves the target, an integer 0..1023 (MOVE value v means x = v * 90 units).
// - A MOVE is written at most once every MOVE_EVERY_STEPS steps, and only when
//   the target changed since the last MOVE.
// - The sim gets only what the recorder wrote for that step, never the thumb.
// - The run ends on a fall, at MAX_STEPS steps or at MAX_INPUTS inputs.
import { INPUT_MOVE, MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS, MOVE_MAX } from '@hakaton/contract';
import { step, view, type Input, type Run } from '@hakaton/sim';

/** The sim starts with the target in the middle: x = 512 * 90 = 46080, half of 360 px. */
export const START_TARGET = (MOVE_MAX + 1) >> 1;

export type EndReason = 'fell' | 'steps' | 'inputs';

/** MOVE units for a thumb drag of dx CSS px on a screen widthCss wide: one screen width is the whole world. */
export function dragToMove(dxCss: number, widthCss: number): number {
  return widthCss > 0 ? (dxCss * (MOVE_MAX + 1)) / widthCss : 0;
}

export class Recorder {
  readonly inputs: Input[] = [];
  /** Steps the run has taken. Every input lies in 0 .. steps - 1. */
  steps = 0;
  end: EndReason | null = null;
  /** Where the thumb has moved the target, kept with its fraction between walls. */
  private pos = START_TARGET;
  private sent = START_TARGET;
  private lastMoveStep = -MOVE_EVERY_STEPS;

  constructor(readonly run: Run) {}

  /** The target the next MOVE would carry: an integer 0..1023. */
  get target(): number {
    return Math.round(this.pos);
  }

  /** Moves the target by delta MOVE units; the walls stop it. */
  drag(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this.pos = Math.min(MOVE_MAX, Math.max(0, this.pos + delta));
  }

  /** Runs one step. Returns false once the run has ended. */
  tick(): boolean {
    if (this.end !== null) return false;
    const k = this.steps;
    const now: Input[] = [];
    const target = this.target;
    if (target !== this.sent && k - this.lastMoveStep >= MOVE_EVERY_STEPS && this.inputs.length < MAX_INPUTS) {
      const input: Input = [k, INPUT_MOVE, target];
      this.inputs.push(input);
      now.push(input);
      this.sent = target;
      this.lastMoveStep = k;
    }
    step(this.run, now);
    this.steps = k + 1;
    if (!view(this.run).alive) this.end = 'fell';
    else if (this.steps >= MAX_STEPS) this.end = 'steps';
    else if (this.inputs.length >= MAX_INPUTS) this.end = 'inputs';
    return true;
  }
}
