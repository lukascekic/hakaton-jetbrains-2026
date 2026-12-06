// One run on the phone: canvas, touch input, fixed-step loop, recorder,
// drawing. The run ends on a fall, at MAX_STEPS or at the input limit (the
// recorder decides), and the caller gets what it needs to send the run.
//
// The game draws at once, with stand-in shapes and the system monospace font;
// pictures and fonts replace them when they arrive (assets.ts), so nothing
// holds the first touch back.
import type { Pack } from '@hakaton/contract';
import type { Input, PackShape, Result, RoundRef, SimConfig, SimEvent, View } from '@hakaton/sim';
import tuning from '../../../design/tuning.json' with { type: 'json' };
import { loadAssets } from './assets';
import type { GameDebug, Rect, ScreenLayout } from './debug';
import { Renderer } from './draw';
import { FrameMeter } from './fps';
import { airButtonBox, drawNumbers, fieldFor, HUD_H, plateBoxes, thumbZone, touchTarget, WORLD_W, type Box, type Field } from './layout';
import { runLoop } from './loop';
import { realSim, type SimPort } from './port';
import { dragToWorld, Recorder, type EndReason } from './recorder';
import { attachInput } from './thumb';

export interface GameSetup {
  round: RoundRef; shape: PackShape; config: SimConfig;
  /** Texts for plates and enemies. */
  pack: Pack;
  /** restore() and go on from there. */
  resume?: { inputs: readonly Input[]; steps: number };
  /** Keep this many input slots free (1 while a CONTINUE may still come). */
  reserveInputs?: number;
  /** Called once per drawn frame, with the inputs so far (the recruit reports at step 900). */
  onFrame?: (v: View, inputs: readonly Input[]) => void;
}
export interface GameEnd { steps: number; inputs: readonly Input[]; result: Result; end: EndReason }

/** Device pixels per CSS px are capped here: more costs frames on a phone and is not seen. */
const MAX_DPR = 2;
/** Hit stop on a right plate: 40 to 80 ms (dizajn section 8, item 5). */
const FREEZE_MS = 60;

/** Starts a run inside host. Returns a function that removes the game from the page. */
export function startGame(host: HTMLElement, setup: GameSetup, onEnd: (end: GameEnd) => void): () => void {
  return startGameWith(host, setup, onEnd, realSim);
}

/** startGame on a given simulation port (tests and the helper page hand a fake one). */
export function startGameWith(host: HTMLElement, setup: GameSetup, onEnd: (end: GameEnd) => void, sim: SimPort): () => void {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none';
  host.append(canvas);
  const ctx = canvas.getContext('2d', { alpha: false })!;

  const assets = loadAssets();
  const nums = drawNumbers(setup.config);
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new Renderer(ctx, assets, setup.pack, nums, tuning.display.platformCode !== 0, reducedMotion);

  let field: Field = { left: 0, width: 1, height: 1 };
  const scale = (): number => field.width / WORLD_W;
  const viewH = (): number => field.height / scale();
  const resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const w = host.clientWidth;
    const h = host.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    field = fieldFor(w, h);
    renderer.resize(field, dpr);
  };
  resize();
  window.addEventListener('resize', resize);

  const r = setup.resume;
  const run = r !== undefined
    ? sim.restore(setup.round, setup.shape, setup.config, r.inputs, r.steps)
    : sim.createRun(setup.round, setup.shape, setup.config);
  const rec = new Recorder(run, {
    sim,
    resume: r,
    reserveInputs: setup.reserveInputs,
    minCenterPx: nums.minCenterPx,
    maxCenterPx: nums.maxCenterPx,
  });

  let dragged = false;
  const detachInput = attachInput(canvas, {
    classify: (x, y) => touchTarget((x - field.left) / scale(), y / scale(), viewH()),
    air: () => {
      rec.pressAir();
      renderer.pressAir(performance.now());
    },
    drag: (dx) => {
      dragged = true;
      rec.drag(dragToWorld(dx, field.width));
    },
  });

  const meter = new URLSearchParams(location.search).has('fps') ? new FrameMeter() : null;
  let fpsText: string | null = meter === null ? null : 'fps …';
  let lastFrameAt: number | null = null;
  let frameNo = 0;

  const toCss = (b: Box): Rect => ({ x: field.left + b.x * scale(), y: b.y * scale(), w: b.w * scale(), h: b.h * scale() });
  const debug: GameDebug = {
    readyAt: null,
    layout(): ScreenLayout {
      const vh = viewH();
      const v = rec.view;
      const plates = v.gateRows
        .filter((row) => row.plates.every((p) => p.state === 'idle'))
        .flatMap((row) => plateBoxes(row, renderer.cam, v.unit))
        .filter((b) => b.y + b.h > HUD_H && b.y < vh);
      return {
        hud: toCss({ x: 0, y: 0, w: WORLD_W, h: HUD_H }),
        thumb: toCss(thumbZone(vh)),
        air: toCss(airButtonBox(vh)),
        popup: renderer.popup === null ? null : toCss(renderer.popup),
        plates: plates.map(toCss),
      };
    },
    fps: () => (meter === null ? null : meter.share(performance.now())),
  };
  window.__kodee = debug;

  const events: SimEvent[] = [];
  let finished = false;
  /** Item 5: the game stands still for a moment after a right plate. */
  let frozenUntil = -1;
  const stopLoop = runLoop((steps) => {
    const now = performance.now();
    events.length = 0;
    const run = now < frozenUntil ? 0 : steps;
    for (let i = 0; i < run && rec.end === null; i += 1) {
      rec.tick();
      for (const e of rec.view.events) {
        events.push(e);
        if (e.kind === 'hit') frozenUntil = now + FREEZE_MS;
      }
      if (now < frozenUntil) break;
    }
    if (meter !== null) {
      if (lastFrameAt !== null) meter.add(now, now - lastFrameAt);
      frameNo += 1;
      if (frameNo % 30 === 0) {
        const m = meter.share(now);
        fpsText = `≤20 ms ${(m.share * 100).toFixed(1)}% of ${m.frames}`;
      }
    }
    lastFrameAt = now;
    renderer.draw({
      v: rec.view,
      events,
      now,
      airPending: rec.airPending,
      steerHint: !dragged && rec.steps < 600,
      fpsText,
    });
    if (debug.readyAt === null) debug.readyAt = now;
    setup.onFrame?.(rec.view, rec.inputs);
    if (rec.end !== null && !finished) {
      finished = true;
      stopLoop();
      detachInput();
      onEnd({ steps: rec.steps, inputs: rec.inputs, result: sim.result(rec.run), end: rec.end });
    }
  });

  return () => {
    stopLoop();
    detachInput();
    window.removeEventListener('resize', resize);
    canvas.remove();
    if (window.__kodee === debug) delete window.__kodee;
  };
}
