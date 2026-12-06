// The input recorder. No DOM: the page hands it thumb movement and AIR
// presses, it decides which inputs the run gets, and it is the only caller of
// step().
//
// - Steering is a relative thumb drag (dizajn, section 1): the phone keeps the
//   target in world px, target += thumb travel * 1.5, held inside 20..340 px.
//   A MOVE carries round(target * 1024 / 360).
// - A MOVE is written at most once every MOVE_EVERY_STEPS steps, and only when
//   the value changed since the last MOVE.
// - AIR: a press writes POWER 1 in the first step in which Air is charged. A
//   press up to 150 ms before that is remembered; an older one is dropped.
// - The sim gets only what the recorder wrote for that step, never the thumb.
// - The run ends on a fall, at MAX_STEPS steps, or at MAX_INPUTS inputs minus
//   the slots kept free (reserveInputs: 1 while a CONTINUE may still come).
import { INPUT_MOVE, INPUT_POWER, MAX_INPUTS, MAX_STEPS, MOVE_EVERY_STEPS, MOVE_MAX } from '@hakaton/contract';
import type { Input, Run, View } from '@hakaton/sim';
import { realSim, type SimPort } from './port';

/** The sim starts with the target in the middle: x = 512 * 90 = 46080, half of 360 px. */
export const START_TARGET = (MOVE_MAX + 1) >> 1;
/** Thumb travel to target travel, both in world px. */
export const STEER_GAIN = 1.5;
/** An AIR press is remembered this long: 150 ms. */
export const AIR_BUFFER_STEPS = 9;
const WORLD_PX = 360;
const MOVE_RANGE = MOVE_MAX + 1;
const POWER_AIR = 1;

export type EndReason = 'fell' | 'steps' | 'inputs';

export interface RecorderOptions {
  sim?: SimPort;
  /** The run was restored to this point: go on from these inputs and this step. */
  resume?: { inputs: readonly Input[]; steps: number };
  /** Input slots to keep free at the end. */
  reserveInputs?: number;
  /** Limits of the target in world px (kodee.minCenterPx, kodee.maxCenterPx). */
  minCenterPx?: number;
  maxCenterPx?: number;
}

/** World px of target travel for a thumb drag of dxCss on a play field widthCss wide. */
export function dragToWorld(dxCss: number, widthCss: number): number {
  return widthCss > 0 ? ((dxCss * WORLD_PX) / widthCss) * STEER_GAIN : 0;
}

/** Air can be started: charged and not running. */
export function airCharged(air: View['air']): boolean {
  return air.need > 0 && air.charge >= air.need && air.activeSteps === 0;
}

function moveValue(px: number): number {
  return Math.min(MOVE_MAX, Math.max(0, Math.round((px * MOVE_RANGE) / WORLD_PX)));
}

export class Recorder {
  readonly inputs: Input[] = [];
  /** Steps the run has taken. Every input lies in 0 .. steps - 1. */
  steps = 0;
  end: EndReason | null = null;
  /** The view after the last step. */
  view: View;
  /** Where the thumb has moved the target, in world px, kept with its fraction. */
  private pos = WORLD_PX / 2;
  private sent = START_TARGET;
  private lastMoveStep = -MOVE_EVERY_STEPS;
  private airPressedAt: number | null = null;
  private readonly sim: SimPort;
  private readonly limit: number;
  private readonly minPx: number;
  private readonly maxPx: number;

  constructor(readonly run: Run, options: RecorderOptions = {}) {
    this.sim = options.sim ?? realSim;
    this.limit = Math.max(0, MAX_INPUTS - Math.max(0, options.reserveInputs ?? 0));
    this.minPx = options.minCenterPx ?? 20;
    this.maxPx = options.maxCenterPx ?? 340;
    if (options.resume !== undefined) {
      this.inputs.push(...options.resume.inputs);
      this.steps = options.resume.steps;
      for (const input of this.inputs) {
        if (input[1] !== INPUT_MOVE) continue;
        this.sent = Math.min(MOVE_MAX, Math.max(0, input[2]));
        this.lastMoveStep = input[0];
      }
      this.pos = Math.min(this.maxPx, Math.max(this.minPx, (this.sent * WORLD_PX) / MOVE_RANGE));
    }
    this.view = this.sim.view(run);
    this.checkEnd();
  }

  /** The value the next MOVE would carry: an integer 0..1023. */
  get target(): number {
    return moveValue(this.pos);
  }

  /** The target in world px. */
  get targetPx(): number {
    return this.pos;
  }

  /** Moves the target by delta world px; the limits stop it, with no slack to take up on the way back. */
  drag(deltaWorldPx: number): void {
    if (!Number.isFinite(deltaWorldPx)) return;
    this.pos = Math.min(this.maxPx, Math.max(this.minPx, this.pos + deltaWorldPx));
  }

  /** The AIR button was touched. */
  pressAir(): void {
    this.airPressedAt = this.steps;
  }

  /** True while a remembered AIR press waits for the charge. */
  get airPending(): boolean {
    return this.airPressedAt !== null;
  }

  /** Runs one step. Returns false once the run has ended. */
  tick(): boolean {
    if (this.end !== null) return false;
    const k = this.steps;
    const now: Input[] = [];
    const target = this.target;
    if (target !== this.sent && k - this.lastMoveStep >= MOVE_EVERY_STEPS && this.inputs.length < this.limit) {
      const input: Input = [k, INPUT_MOVE, target];
      this.inputs.push(input);
      now.push(input);
      this.sent = target;
      this.lastMoveStep = k;
    }
    if (this.airPressedAt !== null) {
      if (k - this.airPressedAt > AIR_BUFFER_STEPS) {
        this.airPressedAt = null;
      } else if (airCharged(this.view.air) && this.inputs.length < this.limit) {
        const input: Input = [k, INPUT_POWER, POWER_AIR];
        this.inputs.push(input);
        now.push(input);
        this.airPressedAt = null;
      }
    }
    this.sim.step(this.run, now);
    this.steps = k + 1;
    this.view = this.sim.view(this.run);
    if (this.view.events.some((e) => e.kind === 'return')) {
      // The first-15-s protection put Kodee back on a platform and the sim aims
      // at his new place; the thumb goes on from there, not from the old target.
      this.pos = Math.min(this.maxPx, Math.max(this.minPx, this.view.x / this.view.unit));
      this.sent = moveValue(this.pos);
    }
    this.checkEnd();
    return true;
  }

  private checkEnd(): void {
    if (!this.view.alive) this.end = 'fell';
    else if (this.steps >= MAX_STEPS) this.end = 'steps';
    else if (this.inputs.length >= this.limit) this.end = 'inputs';
  }
}
