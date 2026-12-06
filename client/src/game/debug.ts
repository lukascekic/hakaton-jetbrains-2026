// What the game shows to tests and to the manual Playwright script
// (client/test/e2e): when it became ready for input, where things are on
// screen, and the frame meter of ?fps. Read only; the game never reads it back.

/** CSS px, relative to the top-left corner of the game host. */
export interface Rect { x: number; y: number; w: number; h: number }

export interface ScreenLayout {
  /** The IDE top bar. */
  hud: Rect;
  /** The thumb zone: the lower half of the screen (the AIR button lies inside it and is not part of it). */
  thumb: Rect;
  air: Rect;
  /** The inspection popup, or null when there is none. */
  popup: Rect | null;
  /** Plates of gate rows that are still idle and on screen. */
  plates: Rect[];
}

export interface GameDebug {
  /** performance.now() of the first frame drawn with the input handlers attached; null before that. */
  readyAt: number | null;
  layout(): ScreenLayout;
  /** Share (0..1) of frames up to 20 ms in the last 60 s; null without ?fps. */
  fps(): { share: number; frames: number } | null;
}

declare global {
  interface Window { __kodee?: GameDebug }
}
