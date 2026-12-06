// The ?fps meter: the share of frames that took up to 20 ms, over the last 60 s.

export const GOOD_FRAME_MS = 20;
export const WINDOW_MS = 60_000;
/** Room for 60 s at 240 frames a second. */
const CAPACITY = 16384;

export class FrameMeter {
  private readonly at = new Float64Array(CAPACITY);
  private readonly took = new Float32Array(CAPACITY);
  private head = 0;
  private count = 0;

  /** One frame: when it was drawn and how long after the frame before it. */
  add(nowMs: number, dtMs: number): void {
    this.at[this.head] = nowMs;
    this.took[this.head] = dtMs;
    this.head = (this.head + 1) % CAPACITY;
    if (this.count < CAPACITY) this.count += 1;
  }

  share(nowMs: number): { share: number; frames: number } {
    let frames = 0;
    let good = 0;
    for (let i = 1; i <= this.count; i += 1) {
      const at = (this.head - i + CAPACITY) % CAPACITY;
      if (this.at[at]! < nowMs - WINDOW_MS) break;
      frames += 1;
      if (this.took[at]! <= GOOD_FRAME_MS) good += 1;
    }
    return { share: frames === 0 ? 1 : good / frames, frames };
  }
}
