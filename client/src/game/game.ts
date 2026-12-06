// One run on the phone: canvas, thumb, fixed-step loop, recorder. The run ends
// on a fall, at MAX_STEPS or at MAX_INPUTS (the recorder decides), and the
// caller gets what it needs to send the run.
import { createRun, result, view, type Input, type PackShape, type Result, type RoundRef, type SimConfig } from '@hakaton/sim';
import { drawFrame, fieldFor, type Field } from './draw';
import { runLoop } from './loop';
import { dragToMove, Recorder, type EndReason } from './recorder';
import { attachThumb } from './thumb';

/** Thumb drag to target: 1 means one field width of drag crosses the whole world. */
const DRAG_GAIN = 1;
/** MOVE value v means x = v * 90 units (decisions.md, task 02). */
const MOVE_SCALE = 90;

export interface GameSetup { round: RoundRef; shape: PackShape; config: SimConfig }
export interface GameEnd { steps: number; inputs: readonly Input[]; result: Result; end: EndReason }

/** Starts a run inside host. Returns a function that removes the game from the page. */
export function startGame(host: HTMLElement, setup: GameSetup, onEnd: (end: GameEnd) => void): () => void {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  host.append(canvas);
  const ctx = canvas.getContext('2d', { alpha: false })!;

  let field: Field = { left: 0, width: 1, height: 1 };
  let dpr = 1;
  const resize = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = host.clientWidth;
    const h = host.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    field = fieldFor(w, h);
  };
  resize();
  window.addEventListener('resize', resize);

  const rec = new Recorder(createRun(setup.round, setup.shape, setup.config));
  const detachThumb = attachThumb(canvas, (dx) => rec.drag(dragToMove(dx, field.width) * DRAG_GAIN));

  let finished = false;
  const stopLoop = runLoop((steps) => {
    for (let i = 0; i < steps && rec.end === null; i += 1) rec.tick();
    drawFrame(ctx, view(rec.run), field, dpr, rec.end === null ? rec.target * MOVE_SCALE : null);
    if (rec.end !== null && !finished) {
      finished = true;
      stopLoop();
      detachThumb();
      onEnd({ steps: rec.steps, inputs: rec.inputs, result: result(rec.run), end: rec.end });
    }
  });

  return () => {
    stopLoop();
    detachThumb();
    window.removeEventListener('resize', resize);
    canvas.remove();
  };
}
