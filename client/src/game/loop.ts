// Fixed step (order 04-1): the sim always steps 1/60 s; the phone measures real
// time and runs as many steps as that time holds. One frame counts as at most
// 100 ms, so a hidden tab pauses the game instead of skipping ahead.

export const STEP_MS = 1000 / 60;
export const MAX_FRAME_MS = 100;
/** Float slack, so that 60 frames of 1000/60 ms give exactly 60 steps. */
const SLACK_MS = 1e-6;

export class FixedStep {
  private acc = 0;

  /** How many steps to run for a frame that took dtMs. */
  advance(dtMs: number): number {
    const dt = Number.isFinite(dtMs) ? Math.min(MAX_FRAME_MS, Math.max(0, dtMs)) : 0;
    this.acc += dt;
    let n = 0;
    while (this.acc + SLACK_MS >= STEP_MS) {
      this.acc -= STEP_MS;
      n += 1;
    }
    if (this.acc < 0) this.acc = 0;
    return n;
  }
}

/** Calls frame(steps) on every animation frame until the returned stop() is called. */
export function runLoop(frame: (steps: number) => void): () => void {
  const fixed = new FixedStep();
  let last: number | null = null;
  let id = 0;
  let running = true;
  const tick = (): void => {
    if (!running) return;
    // The clock is read here rather than taken from requestAnimationFrame, so
    // every browser measures frames with the same clock.
    const now = performance.now();
    const steps = last === null ? 0 : fixed.advance(now - last);
    last = now;
    frame(steps);
    if (running) id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return () => {
    running = false;
    cancelAnimationFrame(id);
  };
}
