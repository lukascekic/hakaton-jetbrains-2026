// Fake simulations for the game screen (order 05-2): a pack, still pictures of
// the game in its states, and a live overlay on the bare jumper. A dev aid for
// the helper page (client/test/e2e/harness.html) and for tests, while order
// 05-1 is filling the drawing fields of View. Not a second simulation.
//
// Units are 1/256 px, y grows upward. Numbers follow design/tuning.json.
import type { Pack } from '@hakaton/contract';
import type {
  GateLogEntry, Input, PlateState, Result, Run, SimEvent, View, ViewGateRow, ViewPlatform, ViewPlate,
} from '@hakaton/sim';
import { realSim, type SimPort } from '../../src/game/port';

const U = 256;
const WORLD_W = 360 * U;
const BAND_H = 92 * U;
const TRIGGER = 46 * U;
const LEASH = 320 * U;
const STAIR_EVERY = 168;
const STAIR_X = [24, 132, 240] as const;
const INPUT_POWER = 2;

export const fixturePack: Pack = {
  formatVersion: 1,
  packId: 'fixture',
  title: 'Fixture',
  lang: 'en',
  pairs: [
    {
      id: 'null-safe-call', enemy: { icon: 'ghost', label: 'null' }, right: { chip: '?.' },
      traps: [{ chip: '!!', why: 'Throws a NullPointerException when the value is null.' }, { chip: '==', why: 'Compares, it does not call.' }],
      fixed: 'user?.name', ask: 'When is !! fine after all?',
    },
    {
      id: 'elvis', enemy: { icon: 'bomb', label: 'crash' }, right: { chip: '?:' },
      traps: [{ chip: '!!', why: 'Crashes on null instead of falling back.' }, { chip: 'as', why: 'A cast does not give a default.' }],
      fixed: 'name ?: "guest"', ask: 'What does ?: return?',
    },
    {
      id: 'val-over-var', enemy: { icon: 'lock', label: 'mutation' }, right: { chip: 'val' },
      traps: [{ chip: 'var', why: 'Anyone can change it later.' }, { chip: 'let', why: 'let is a scope function, not a declaration.' }],
      fixed: 'val total = a + b', ask: 'When do you need var?',
    },
    {
      id: 'says-done', enemy: { icon: 'robot', label: 'says done' }, right: { chip: 'Review' },
      traps: [{ chip: 'Trust', why: 'Done is a claim until someone reads the diff.' }, { chip: 'Merge', why: 'Merging unread code moves the bug to main.' }],
      fixed: 'review the diff', ask: 'What do you check first in a diff?',
    },
    {
      id: 'safe-cast', enemy: { icon: 'mask', label: 'wrong type' }, right: { chip: 'as?' },
      traps: [{ chip: 'as', why: 'Throws ClassCastException on a wrong type.' }],
      fixed: 'x as? String', ask: 'What does as? give on a miss?',
    },
  ],
};

export type FixtureState = 'announce' | 'row' | 'hit' | 'miss' | 'air' | 'airReady';

const px = (v: number): number => Math.round(v * U);
const plat = (kind: ViewPlatform['kind'], x: number, y: number, w: number, gone = false): ViewPlatform =>
  ({ x: px(x), y: px(y), w: px(w), kind, gone });

/** Left edges and width of the plates of one row, in px. */
function plateBoxes(count: number): { x: number; w: number }[] {
  return count === 3 ? [8, 126, 244].map((x) => ({ x, w: 108 })) : [8, 188].map((x) => ({ x, w: 164 }));
}

function rowOf(id: number, bottomPx: number, pairIndex: number, choices: readonly number[], states: readonly PlateState[], bulbPlate: number | null): ViewGateRow {
  const plates: ViewPlate[] = plateBoxes(choices.length).map((b, i) => ({ x: px(b.x), w: px(b.w), choice: choices[i]!, state: states[i] ?? 'idle' }));
  return { id, y: px(bottomPx), bandH: BAND_H, pairIndex, plates, bulbPlate, announced: true };
}

/** The approach platform 60 px under the band and one exit platform 40 px over each plate. */
function rowPlatforms(bottomPx: number, count: number): ViewPlatform[] {
  return [
    plat('approach', 132, bottomPx - 60, 96),
    ...plateBoxes(count).map((b) => plat('exit', b.x + b.w / 2 - 34, bottomPx + 92 + 40, 68)),
  ];
}

/** A still picture of the game in one state, modelled on design/ekrani-igra.html. */
export function fixtureView(state: FixtureState): View {
  const B = 4800; // bottom edge of the gate band, px
  let x = 180, y = 0, vy = 0, bestY = 0;
  let platforms: ViewPlatform[] = [];
  let gateRows: ViewGateRow[] = [];
  let announce: View['announce'] = null;
  let swarm: View['swarm'] = null;
  let bulbRowsLeft = 0;
  let air = { charge: 2, need: 4, activeSteps: 0 };
  const gateLog: GateLogEntry[] = [];
  const below = [plat('plain', 130, B - 400, 72), plat('plain', 40, B - 470, 72), plat('plain', 200, B - 540, 72)];
  const climb = [plat('plain', 60, B - 320, 72), plat('plain', 210, B - 240, 72), plat('plain', 96, B - 150, 72)];

  if (state === 'announce' || state === 'airReady') {
    // Kodee is 400 px under the row: the row is above a 528 px tall view, the popup shows the fixes.
    bestY = B - 400; y = bestY - 30; vy = 1400; x = 166;
    platforms = [...below, ...climb, ...rowPlatforms(B, 2)];
    gateRows = [rowOf(1, B, 0, [0, 1], ['idle', 'idle'], 0)];
    announce = { rowId: 1, pairIndex: 0, choices: [0, 1] };
    bulbRowsLeft = 3;
    swarm = { y: px(bestY - 300), speed: 192, nextStepIn: 400 };
    if (state === 'airReady') air = { charge: 4, need: 4, activeSteps: 0 };
  } else if (state === 'row') {
    // Kodee stands on the approach platform; three plates of the agents pair are on screen.
    bestY = B - 60; y = bestY; vy = 0;
    platforms = [...climb, plat('plain', 44, B - 108, 72), plat('plain', 200, B - 124, 72), ...rowPlatforms(B, 3)];
    gateRows = [rowOf(1, B, 3, [1, 0, 2], ['idle', 'idle', 'idle'], null)];
    announce = { rowId: 1, pairIndex: 3, choices: [1, 0, 2] };
    swarm = { y: px(bestY - 300), speed: 192, nextStepIn: 400 };
  } else if (state === 'hit' || state === 'miss') {
    const right = state === 'hit';
    // Just past the trigger line: on a hit Kodee is launched, on a miss it is a plain jump.
    y = B + (right ? 90 : 100); bestY = y; vy = right ? 5376 : 2300; x = right ? 90 : 270;
    platforms = [plat('plain', 44, B - 108, 72), plat('plain', 200, B - 124, 72), ...rowPlatforms(B, 2)];
    gateRows = [rowOf(1, B, 0, [0, 1], right ? ['right', 'faded'] : ['idle', 'wrong'], null)];
    swarm = { y: px(bestY - (right ? 320 : 150)), speed: 192, nextStepIn: 400 };
    gateLog.push({ rowId: 1, pairIndex: 0, plates: 2, bulb: false, choice: right ? 0 : 1, right, announceStep: 100, triggerStep: 260 });
    air = { charge: right ? 3 : 2, need: 4, activeSteps: 0 };
  } else {
    // Air is running: three rows of stairs, the invented one in the middle row.
    const S = 5376; // top of the middle row, px (a multiple of 168)
    y = S + 8; bestY = y; vy = 3600; x = 180;
    platforms = [plat('plain', 150, S - 250, 60)];
    [S - STAIR_EVERY, S, S + STAIR_EVERY].forEach((rowY, r) => {
      STAIR_X.forEach((sx, c) => platforms.push(plat(r === 1 && c === 2 ? 'fake' : 'stair', sx, rowY, 96)));
    });
    swarm = { y: px(bestY - 200), speed: 256, nextStepIn: 200 };
    air = { charge: 0, need: 3, activeSteps: 240 };
  }

  return {
    step: 0, height: Math.floor(bestY / 12), alive: true,
    x: px(x), y: px(y), vy, bestY: px(bestY),
    platforms, worldW: WORLD_W, unit: U, playerHalfW: 3072,
    gateRows, announce, swarm, graceLeft: 0,
    ide: { bulbRowsLeft }, air, events: [], gateLog, continueUsed: false, swarmSteps: swarm ? 600 : -1,
  };
}

interface StaticRun extends Run { n: number }

/** A frozen world: the view is always fixtureView(state); hit and miss repeat their event every 90 steps. */
export function staticPort(state: FixtureState): SimPort {
  const base = fixtureView(state);
  const kind = state === 'hit' || state === 'miss' ? state : null;
  const make = (n: number): Run => ({ __run: true, n }) as StaticRun;
  return {
    createRun: () => make(0),
    restore: (_round, _shape, _config, _inputs, steps) => make(steps),
    step: (run) => { (run as StaticRun).n += 1; },
    view: (run) => {
      const n = (run as StaticRun).n;
      const events: SimEvent[] = kind !== null && n >= 1 && (n - 1) % 90 === 0 ? [{ kind, rowId: base.gateRows[0]!.id }] : [];
      return { ...base, step: n, events };
    },
    result: (run): Result => ({ height: base.height, hash: '00000000', steps: (run as StaticRun).n, alive: true, fellAtStep: null }),
  };
}

// ---- the live overlay

interface LiveRow { id: number; y: number; pairIndex: number; plates: { x: number; w: number; choice: number; state: PlateState }[]; bulb: number | null; announceStep: number; passed: boolean }
interface Live {
  rows: LiveRow[]; swarmY: number | null; charge: number; airSteps: number;
  events: SimEvent[]; log: GateLogEntry[]; prevY: number; prevVy: number; fellAt: number | null;
}
const AIR_NEED = 2;
const AIR_STEPS = 300;
const SWARM_FROM_STEP = 300;
const SWARM_SPEED = 192;

function liveRow(n: number): LiveRow {
  let pairIndex = n % fixturePack.pairs.length;
  const count = n % 2 === 1 ? 3 : 2;
  if (count === 3 && fixturePack.pairs[pairIndex]!.traps.length < 2) pairIndex = 0;
  const rightAt = (n * 5 + (n >> 1)) % count;
  let trap = 0;
  const plates = plateBoxes(count).map((b, i) => ({ x: px(b.x), w: px(b.w), choice: i === rightAt ? 0 : (trap += 1), state: 'idle' as PlateState }));
  return { id: n + 1, y: px(600 + 840 * n), pairIndex, plates, bulb: n === 0 ? rightAt : null, announceStep: -1, passed: false };
}

function liveStep(s: Live, v: View, inputs: readonly Input[]): void {
  const k = v.step - 1; // the step that has just run
  s.events = [];
  if (v.vy > s.prevVy) s.events.push({ kind: 'land' });
  if (inputs.some((i) => i[1] === INPUT_POWER && i[2] === 1) && s.charge >= AIR_NEED && s.airSteps === 0) {
    s.airSteps = AIR_STEPS; s.charge = 0; s.events.push({ kind: 'airStart' });
  } else if (s.airSteps > 0 && (s.airSteps -= 1) === 0) s.events.push({ kind: 'airEnd' });

  while (s.rows.length === 0 || s.rows[s.rows.length - 1]!.y < v.bestY + px(1500)) s.rows.push(liveRow(s.rows.length));
  if (s.swarmY !== null) s.swarmY += SWARM_SPEED;
  else if (v.step >= SWARM_FROM_STEP) s.swarmY = v.bestY - LEASH;

  for (const row of s.rows) {
    if (row.passed) continue;
    if (row.announceStep < 0 && v.bestY >= row.y - px(600)) row.announceStep = k;
    if (!(s.prevY < row.y + TRIGGER && v.y >= row.y + TRIGGER)) continue;
    // A centre exactly on the border between two plates belongs to the left one.
    let at = row.plates.length - 1;
    while (at > 0 && v.x <= (row.plates[at - 1]!.x + row.plates[at - 1]!.w + row.plates[at]!.x) >> 1) at -= 1;
    const right = row.plates[at]!.choice === 0;
    row.passed = true;
    row.plates.forEach((p, i) => { p.state = i === at ? (right ? 'right' : 'wrong') : right ? 'faded' : 'idle'; });
    s.events.push({ kind: right ? 'hit' : 'miss', rowId: row.id });
    s.log.push({ rowId: row.id, pairIndex: row.pairIndex, plates: row.plates.length, bulb: row.bulb !== null, choice: row.plates[at]!.choice, right, announceStep: row.announceStep, triggerStep: k });
    if (right) s.charge = Math.min(AIR_NEED, s.charge + 1);
    if (s.swarmY !== null) s.swarmY = right ? v.bestY - LEASH : s.swarmY + px(96);
  }
  if (s.swarmY !== null) {
    s.swarmY = Math.max(s.swarmY, v.bestY - LEASH);
    if (s.fellAt === null && s.swarmY >= v.y) { s.fellAt = k; s.events.push({ kind: 'fell' }); }
  }
  s.prevY = v.y;
  s.prevVy = v.vy;
}

function liveView(s: Live, v: View): View {
  const next = s.rows.find((r) => !r.passed && r.announceStep >= 0);
  const platforms: ViewPlatform[] = [...v.platforms];
  if (s.airSteps > 0) {
    // Purely visual: the bare jumper does not land on these.
    const first = Math.floor((v.bestY / U - 240) / STAIR_EVERY);
    for (let r = first; r < first + 5; r += 1) {
      STAIR_X.forEach((sx, c) => platforms.push(plat(r % 2 === 1 && r % 3 === c ? 'fake' : 'stair', sx, r * STAIR_EVERY, 96)));
    }
  }
  return {
    ...v,
    alive: v.alive && s.fellAt === null,
    platforms,
    gateRows: s.rows.filter((r) => r.y > v.bestY - px(1000) && r.y < v.bestY + px(1500))
      .map((r) => ({ id: r.id, y: r.y, bandH: BAND_H, pairIndex: r.pairIndex, plates: r.plates.map((p) => ({ ...p })), bulbPlate: r.passed ? null : r.bulb, announced: r.announceStep >= 0 })),
    announce: next ? { rowId: next.id, pairIndex: next.pairIndex, choices: next.plates.map((p) => p.choice) } : null,
    swarm: s.swarmY === null ? null : { y: s.swarmY, speed: SWARM_SPEED, nextStepIn: 600 - (v.step % 600) },
    graceLeft: Math.max(0, SWARM_FROM_STEP - v.step),
    ide: { bulbRowsLeft: s.rows.some((r) => !r.passed && r.bulb !== null) ? 1 : 0 },
    air: { charge: s.charge, need: AIR_NEED, activeSteps: s.airSteps },
    events: s.events,
    gateLog: s.log,
  };
}

/**
 * The bare jumper with scripted gate rows, announcements, a swarm and Air laid
 * over its view. Gates and stairs do not change the physics underneath. Once
 * order 05-1 is merged the real simulation has all of this: use realSim then.
 */
export function livePort(): SimPort {
  const states = new WeakMap<Run, Live>();
  const of = (run: Run): Live => states.get(run)!;
  const createRun: SimPort['createRun'] = (round, shape, config) => {
    const run = realSim.createRun(round, shape, config);
    const v = realSim.view(run);
    states.set(run, { rows: [], swarmY: null, charge: 0, airSteps: 0, events: [], log: [], prevY: v.y, prevVy: v.vy, fellAt: null });
    return run;
  };
  const step: SimPort['step'] = (run, inputs) => {
    realSim.step(run, inputs);
    liveStep(of(run), realSim.view(run), inputs);
  };
  return {
    createRun,
    step,
    restore: (round, shape, config, inputs, steps) => {
      // Replayed through the overlay, so its state matches the run.
      const run = createRun(round, shape, config);
      for (let k = 0; k < steps; k += 1) step(run, inputs.filter((i) => i[0] === k));
      return run;
    },
    view: (run) => liveView(of(run), realSim.view(run)),
    result: (run) => {
      const r = realSim.result(run);
      const s = of(run);
      return s.fellAt === null ? r : { ...r, alive: false, fellAtStep: s.fellAt };
    },
  };
}
