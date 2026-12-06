// The simulation shared by the phone and the server (ugovor, section 10).
// Pure TypeScript: no clock, no randomness from outside, no browser or Node
// imports, integers only. Multiplication goes through Math.imul; there is no
// division outside idiv. Change behaviour -> raise SIM_VERSION.
//
// Task 04 body: the bare jumper. Platforms from the seed, MOVE steers toward
// a target x, landing on a platform while falling bounces you up, falling too
// far below your best height ends the run. Gates, swarm and speed are task 05.

export const SIM_VERSION = 1;

export type Input = readonly [step: number, kind: number, value: number];
export interface RoundRef { seed: number; simVersion: number }
export interface PackShape { trapsPerPair: readonly number[] }
export type SimConfig = Readonly<Record<string, number>>; // integers only
export interface Result { height: number; hash: string; steps: number; alive: boolean; fellAtStep: number | null }
export interface Platform { readonly x: number; readonly y: number; readonly w: number }

// ---- Task 05: drawing fields shared by orders 05-1 (fills them), 05-2 and
// 05-3 (read them). Not part of the contract (ugovor, section 10): only
// client/src/game and client/src/ui read them. Positions are sim units
// (1/256 px), y grows upward from line 0. Field names may change only
// through the task lead; meanings never.
export type PlatformKind = 'plain' | 'approach' | 'exit' | 'stair' | 'fake' | 'continue';
export interface ViewPlatform extends Platform {
  readonly kind: PlatformKind;
  /** A fake stair that broke, or a platform that no longer carries Kodee. */
  readonly gone: boolean;
}
export type PlateState = 'idle' | 'right' | 'wrong' | 'faded';
export interface ViewPlate {
  readonly x: number;
  readonly w: number;
  /** 0 = the right chip of the pair, 1..2 = trap index + 1 (pack order). */
  readonly choice: number;
  readonly state: PlateState;
}
export interface ViewGateRow {
  readonly id: number;
  /** Bottom edge of the band. */
  readonly y: number;
  readonly bandH: number;
  readonly pairIndex: number;
  readonly plates: readonly ViewPlate[];
  /** Index into plates of the plate under the IDE bulb, or null. */
  readonly bulbPlate: number | null;
  /** True once the announcement for this row has started. */
  readonly announced: boolean;
}
export interface ViewAnnounce {
  readonly rowId: number;
  readonly pairIndex: number;
  /** Plate order of the coming row: choice per plate, left to right. */
  readonly choices: readonly number[];
}
export interface ViewSwarm {
  /** Top edge of the swarm (the Problems panel). */
  readonly y: number;
  /** Units per step. */
  readonly speed: number;
  /** Steps until the next speed step, for the edge pulse before it. */
  readonly nextStepIn: number;
}
export type SimEventKind = 'hit' | 'miss' | 'land' | 'launch' | 'airStart' | 'airEnd' | 'fakeBreak' | 'continue' | 'swarmUp' | 'fell';
export interface SimEvent { readonly kind: SimEventKind; readonly rowId?: number }
export interface GateLogEntry {
  readonly rowId: number;
  readonly pairIndex: number;
  /** Number of plates in the row (2 or 3). */
  readonly plates: number;
  readonly bulb: boolean;
  /** The choice of the plate Kodee went through (see ViewPlate.choice). */
  readonly choice: number;
  readonly right: boolean;
  readonly announceStep: number;
  readonly triggerStep: number;
}
// ---- end of task 05 drawing fields

export interface View {
  readonly step: number;
  readonly height: number;
  readonly alive: boolean;
  // Drawing fields, read only by client/src/game and client/src/ui (not part of the contract).
  readonly x: number;
  readonly y: number;
  readonly vy: number;
  readonly bestY: number;
  readonly platforms: readonly ViewPlatform[];
  readonly worldW: number;
  readonly unit: number;
  readonly playerHalfW: number;
  readonly gateRows: readonly ViewGateRow[];
  readonly announce: ViewAnnounce | null;
  /** null while the swarm has not started. */
  readonly swarm: ViewSwarm | null;
  /** Steps left of the first-15-s protection (or the 2 s after CONTINUE); 0 when over. */
  readonly graceLeft: number;
  readonly ide: { readonly bulbRowsLeft: number };
  readonly air: { readonly charge: number; readonly need: number; readonly activeSteps: number };
  /** Events of the last step only. */
  readonly events: readonly SimEvent[];
  /** Every gate row passed in this run, in order. */
  readonly gateLog: readonly GateLogEntry[];
}
export interface Run { readonly __run: true }

const KIND_MOVE = 1;

/** Sub-pixel units per pixel. */
const UNIT = 256;
/** World width: 360 px (decisions.md, task 02). */
const WORLD_W = 92160;
/** MOVE value v (0..1023) means target x = v * 90 units (decisions.md, task 02). */
const MOVE_SCALE = 90;
const MOVE_MAX = 1023;
const PLAYER_HALF_W = 3072; // 12 px

const DEFAULTS: SimConfig = Object.freeze({
  gravity: 90, // units per step per step (0.35 px)
  jumpVel: 2450, // units per step; apex about 130 px
  moveSpeed: 2304, // max horizontal units per step (9 px)
  gapMin: 10240, // 40 px between platforms
  gapMax: 28160, // 110 px, below the jump apex
  platW: 16384, // 64 px
  deathDepth: 163840, // 640 px below the best height ends the run
  lookAhead: 230400, // platforms exist up to 900 px above the best height
});

interface Cfg {
  gravity: number; jumpVel: number; moveSpeed: number; gapMin: number;
  gapMax: number; platW: number; deathDepth: number; lookAhead: number;
}

interface RunState extends Run {
  step: number;
  x: number;
  y: number;
  vy: number;
  targetX: number;
  bestY: number;
  alive: boolean;
  fellAtStep: number | null;
  rng: number;
  nextPlatY: number;
  platforms: Platform[];
  cfg: Cfg;
  shape: PackShape;
}

/** Integer division, truncated toward zero. The only place a "/" may appear. */
function idiv(a: number, b: number): number {
  // eslint-disable-next-line no-restricted-syntax
  return (a / b) | 0;
}

function pick(config: SimConfig, key: keyof Cfg): number {
  const v = config[key];
  return typeof v === 'number' && Number.isInteger(v) ? v : DEFAULTS[key]!;
}

function nextRandom(s: RunState): number {
  // mulberry32
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}

function rangeInt(s: RunState, lo: number, hi: number): number {
  return lo + (nextRandom(s) % (hi - lo + 1));
}

function generate(s: RunState): void {
  const c = s.cfg;
  while (s.nextPlatY < s.bestY + c.lookAhead) {
    s.nextPlatY += rangeInt(s, c.gapMin, c.gapMax);
    s.platforms.push({ x: rangeInt(s, 0, WORLD_W - c.platW), y: s.nextPlatY, w: c.platW });
  }
  const floor = s.bestY - c.deathDepth - c.gapMax;
  while (s.platforms.length > 0 && s.platforms[0]!.y < floor) s.platforms.shift();
}

export function shapeOf(pack: unknown): PackShape {
  const pairs = (pack as { pairs?: unknown })?.pairs;
  if (!Array.isArray(pairs)) return { trapsPerPair: [] };
  return {
    trapsPerPair: pairs.map((p) => {
      const traps = (p as { traps?: unknown })?.traps;
      return Array.isArray(traps) ? traps.length : 0;
    }),
  };
}

export function configFor(_difficulty: 1 | 2 | 3): SimConfig {
  // Task 04 has one set of numbers for every difficulty; task 05 tunes them.
  return DEFAULTS;
}

export function maxHeight(steps: number, config: SimConfig): number {
  // Every step rises by at most jumpVel units.
  return Math.imul(pick(config, 'jumpVel'), steps) >> 8;
}

export function createRun(round: RoundRef, shape: PackShape, config: SimConfig): Run {
  const cfg: Cfg = {
    gravity: pick(config, 'gravity'),
    jumpVel: pick(config, 'jumpVel'),
    moveSpeed: pick(config, 'moveSpeed'),
    gapMin: pick(config, 'gapMin'),
    gapMax: pick(config, 'gapMax'),
    platW: pick(config, 'platW'),
    deathDepth: pick(config, 'deathDepth'),
    lookAhead: pick(config, 'lookAhead'),
  };
  const start = WORLD_W >> 1;
  const s: RunState = {
    __run: true,
    step: 0,
    x: start,
    y: 0,
    vy: cfg.jumpVel,
    targetX: start,
    bestY: 0,
    alive: true,
    fellAtStep: null,
    rng: round.seed | 0,
    nextPlatY: 0,
    platforms: [{ x: 0, y: 0, w: WORLD_W }],
    cfg,
    shape,
  };
  generate(s);
  return s;
}

export function step(run: Run, inputsForThisStep: readonly Input[]): void {
  const s = run as RunState;
  if (!s.alive) {
    s.step += 1;
    return;
  }
  for (const input of inputsForThisStep) {
    if (input[1] === KIND_MOVE) {
      const v = input[2] < 0 ? 0 : input[2] > MOVE_MAX ? MOVE_MAX : input[2];
      s.targetX = Math.imul(v, MOVE_SCALE);
    }
    // POWER (task 05) and CONTINUE (task 06) do nothing yet.
  }
  const c = s.cfg;

  const dx = s.targetX - s.x;
  s.x += dx > c.moveSpeed ? c.moveSpeed : dx < -c.moveSpeed ? -c.moveSpeed : dx;
  if (s.x < PLAYER_HALF_W) s.x = PLAYER_HALF_W;
  if (s.x > WORLD_W - PLAYER_HALF_W) s.x = WORLD_W - PLAYER_HALF_W;

  const prevY = s.y;
  s.vy -= c.gravity;
  s.y += s.vy;
  if (s.vy < 0) {
    let landY = -1;
    for (const p of s.platforms) {
      if (prevY >= p.y && s.y <= p.y && p.y > landY
        && s.x + PLAYER_HALF_W > p.x && s.x - PLAYER_HALF_W < p.x + p.w) {
        landY = p.y;
      }
    }
    if (landY >= 0) {
      s.y = landY;
      s.vy = c.jumpVel;
    }
  }
  if (s.y > s.bestY) s.bestY = s.y;
  generate(s);
  if (s.y < s.bestY - c.deathDepth) {
    s.alive = false;
    s.fellAtStep = s.step;
  }
  s.step += 1;
}

function hashOf(s: RunState): string {
  let h = 0x811c9dc5 | 0;
  const values = [s.step, s.x, s.y, s.vy, s.targetX, s.bestY, s.alive ? 1 : 0, s.rng, s.nextPlatY, s.platforms.length];
  for (const v of values) h = Math.imul(h ^ (v | 0), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function view(run: Run): View {
  const s = run as RunState;
  return {
    step: s.step,
    height: s.bestY >> 8,
    alive: s.alive,
    x: s.x,
    y: s.y,
    vy: s.vy,
    bestY: s.bestY,
    // Task 05 placeholders until order 05-1 fills them.
    platforms: s.platforms.map((p) => ({ ...p, kind: 'plain' as const, gone: false })),
    worldW: WORLD_W,
    unit: UNIT,
    playerHalfW: PLAYER_HALF_W,
    gateRows: [],
    announce: null,
    swarm: null,
    graceLeft: 0,
    ide: { bulbRowsLeft: 0 },
    air: { charge: 0, need: 0, activeSteps: 0 },
    events: [],
    gateLog: [],
  };
}

export function result(run: Run): Result {
  const s = run as RunState;
  return { height: s.bestY >> 8, hash: hashOf(s), steps: s.step, alive: s.alive, fellAtStep: s.fellAtStep };
}

function advance(run: Run, inputs: readonly Input[], steps: number): void {
  let i = 0;
  const now: Input[] = [];
  for (let k = 0; k < steps; k += 1) {
    now.length = 0;
    while (i < inputs.length && inputs[i]![0] === k) {
      now.push(inputs[i]!);
      i += 1;
    }
    step(run, now);
  }
}

export function replay(
  round: RoundRef, shape: PackShape, config: SimConfig,
  inputs: readonly Input[], steps: number, _canContinue: boolean,
): Result {
  // CONTINUE is task 06; until then canContinue changes nothing.
  const run = createRun(round, shape, config);
  advance(run, inputs, steps);
  return result(run);
}

export function restore(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number): Run {
  const run = createRun(round, shape, config);
  advance(run, inputs, steps);
  return run;
}
