// The simulation shared by the phone and the server (ugovor, section 10).
// Pure TypeScript: no clock, no randomness from outside, no browser or Node
// imports (the one exception is design/tuning.json, the numbers of the rules),
// integers only. Multiplication goes through Math.imul; there is no division
// outside idiv. Change behaviour -> raise SIM_VERSION.
//
// Task 05 body: every rule of docs/dizajn.md section 1. The jumper, platforms
// that narrow with height, gate rows you fly through, the swarm, the first
// 15 s of protection, the IDE bulb, Air stairs and CONTINUE after a fall.
import tuning from '../../design/tuning.json' with { type: 'json' };

export const SIM_VERSION = 6;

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
  /** Pair of the pack; negative for a practice row (TUTORIAL_ROWS): -1 "select true", -2 "select red". */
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
export type SimEventKind = 'hit' | 'miss' | 'land' | 'launch' | 'airStart' | 'airEnd' | 'fakeBreak' | 'continue' | 'swarmUp' | 'fell' | 'return';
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
  /**
   * The camera anchor: the highest feet position since the run started, or
   * since the last grace return or CONTINUE (those put Kodee lower). The
   * score is `height`; the fall line is bestY - 240 px.
   */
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
  // Added by order 05-1 (new fields, outside the shared block above).
  /** True once this run has used its one CONTINUE. */
  readonly continueUsed: boolean;
  /** Steps since the swarm started moving; -1 before. */
  readonly swarmSteps: number;
}
export interface Run { readonly __run: true }

const KIND_MOVE = 1;
const KIND_POWER = 2;
const KIND_CONTINUE = 3;
const POWER_AIR = 1;

/** Sub-pixel units per pixel. */
const UNIT = 256;
/** MOVE value v (0..1023) means target x = v * 90 units (docs/dizajn.md, section 1). */
const MOVE_SCALE = 90;
const MOVE_MAX = 1023;
/** Platforms are generated this far above the camera anchor. */
const LOOK_AHEAD_PX = 760;
/** Air stairs are built this many rows above the camera anchor. */
const STAIR_ROWS_AHEAD = 3;
/** Platforms and rows this far below the fall line are dropped. */
const KEEP_BELOW_PX = 200;
/** A platform that stopped carrying Kodee stays in the view this many steps. */
const GONE_STEPS = 30;
/**
 * Clearance between platforms: two platforms whose heights are closer than
 * thickness + CLEAR_PX are at least CLEAR_PX apart sideways, and no platform
 * stands within CLEAR_PX of a gate band (it runs across the whole world).
 */
const CLEAR_PX = 12;

// ---------------------------------------------------------------- config

const SIM_BLOCKS = ['world', 'kodee', 'platforms', 'gates', 'swarm', 'ide', 'air', 'grace', 'continue'] as const;
const configs = new Map<number, SimConfig>();

/** design/tuning.json flattened by the rule of docs/dizajn.md, section 1, in design units. */
export function configFor(difficulty: 1 | 2 | 3): SimConfig {
  const cached = configs.get(difficulty);
  if (cached) return cached;
  const t = tuning as unknown as Record<string, Record<string, unknown>>;
  const out: Record<string, number> = {};
  const put = (key: string, value: unknown): void => {
    if (typeof value === 'number') out[key] = value;
  };
  for (const block of SIM_BLOCKS) {
    for (const [key, value] of Object.entries(t[block]!)) put(block + key[0]!.toUpperCase() + key.slice(1), value);
  }
  const level = (t.difficulty as Record<string, Record<string, unknown>>)[String(difficulty)]!;
  for (const [key, value] of Object.entries(level)) put(key, value);
  const frozen = Object.freeze(out);
  configs.set(difficulty, frozen);
  return frozen;
}

/** Integer division, truncated toward zero. The only place a "/" may appear. */
function idiv(a: number, b: number): number {
  // eslint-disable-next-line no-restricted-syntax
  return (a / b) | 0;
}

const px = (v: number): number => Math.imul(v, UNIT);
const msToSteps = (ms: number): number => idiv(Math.imul(ms, 3), 50);
const speedToUnits = (v: number): number => idiv(Math.imul(v, 64), 15);
const accelToUnits = (a: number): number => idiv(Math.imul(a, 16), 225);
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The numbers of one run, converted once to sim units (1/256 px, steps). */
interface Cfg {
  worldW: number; line: number; fallDepth: number; halfW: number;
  feetReach: number; jumpVel: number; gravity: number; halfG: number; maxFall: number; steer: number; minX: number; maxX: number;
  thick: number; wStartPx: number; wEndPx: number; gapStartPx: number; gapEndPx: number; rampPx: number; maxSide: number; extraPct: number;
  firstAt: number; every: number; band: number; trig: number; approach: number; approachW: number; exitAbove: number;
  gMargin: number; twoW: number; twoGap: number; threeW: number; threeGap: number; launch: number; announceAt: number; pairsPerRound: number;
  leash: number; wrongJump: number; swarmUp: number; swarmMax: number;
  hintUnlock: number; hintWrong: number;
  airSteps: number; stairEvery: number; stairsPerRow: number; stairW: number; colGap: number; airMargin: number; stairVel: number;
  fakeEvery: number; noGateAfter: number;
  graceSteps: number; safeW: number; contGraceSteps: number; contBoost: number; jumpUp: number;
  swarmStart: number; swarmStartSpeed: number; swarmEvery: number; threeFrom: number; ideAt: number; airAt: number; airEvery: number;
  lookAhead: number; clear: number;
}

/** How high a jump at speed v rises, with the step's average speed (as in step()). */
function riseOf(v: number, gravity: number): number {
  const halfG = gravity >> 1;
  let y = 0;
  for (let vel = v; vel - halfG > 0; vel -= gravity) y += vel - halfG;
  return y;
}

function toCfg(config: SimConfig): Cfg {
  const base = configFor(2);
  const n = (key: string): number => {
    const v = config[key];
    return typeof v === 'number' && Number.isInteger(v) ? v : base[key]!;
  };
  const gravity = accelToUnits(n('kodeeGravity'));
  return {
    worldW: px(n('worldWidthPx')),
    line: Math.max(1, px(n('worldLinePx'))),
    fallDepth: px(n('worldAnchorBelowPx')),
    halfW: px(n('kodeeWidthPx')) >> 1,
    feetReach: px((n('kodeeFeetWidthPx') >> 1) + n('kodeeLandForgivePx')),
    jumpVel: speedToUnits(n('kodeeJumpSpeed')),
    gravity,
    halfG: gravity >> 1,
    maxFall: speedToUnits(n('kodeeMaxFallSpeed')),
    steer: speedToUnits(n('kodeeSteerSpeed')),
    minX: px(n('kodeeMinCenterPx')),
    maxX: px(n('kodeeMaxCenterPx')),
    thick: px(n('platformsThicknessPx')),
    wStartPx: n('platformsWidthStartPx'),
    wEndPx: n('platformsWidthEndPx'),
    gapStartPx: n('platformsGapStartPx'),
    gapEndPx: n('platformsGapEndPx'),
    rampPx: Math.max(1, n('platformsRampOverPx')),
    maxSide: px(n('platformsMaxSidewaysPx')),
    extraPct: n('platformsExtraPlatformPct'),
    firstAt: px(n('gatesFirstAtPx')),
    every: px(n('gatesEveryPx')),
    band: px(n('gatesBandHeightPx')),
    trig: px(n('gatesTriggerAtPx')),
    approach: px(n('gatesApproachPx')),
    approachW: px(n('gatesApproachWidthPx')),
    exitAbove: px(n('gatesExitAbovePx')),
    gMargin: px(n('gatesMarginPx')),
    twoW: px(n('gatesTwoWidthPx')),
    twoGap: px(n('gatesTwoGapPx')),
    threeW: px(n('gatesThreeWidthPx')),
    threeGap: px(n('gatesThreeGapPx')),
    launch: speedToUnits(n('gatesLaunchSpeed')),
    announceAt: px(n('gatesAnnounceAtPx')),
    pairsPerRound: Math.max(1, n('gatesPairsPerRound')),
    leash: px(n('swarmLeashPx')),
    wrongJump: px(n('swarmWrongGateJumpPx')),
    swarmUp: speedToUnits(n('swarmSpeedStepUp')),
    swarmMax: speedToUnits(n('swarmSpeedMax')),
    hintUnlock: n('ideHintRowsOnUnlock'),
    hintWrong: n('ideHintRowsAfterWrong'),
    airSteps: msToSteps(n('airDurationMs')),
    stairEvery: Math.max(px(1), px(n('airStairEveryPx'))),
    stairsPerRow: Math.max(1, n('airStairsPerRow')),
    stairW: px(n('airStairWidthPx')),
    colGap: px(n('airColumnGapPx')),
    airMargin: px(n('airMarginPx')),
    stairVel: speedToUnits(n('airStairJumpSpeed')),
    fakeEvery: Math.max(1, n('airFakeEveryRows')),
    noGateAfter: px(n('airNoGateAfterPx')),
    graceSteps: msToSteps(n('graceMs')),
    safeW: px(n('continueSafeWidthPx')),
    contGraceSteps: msToSteps(n('continueGraceMs')),
    contBoost: speedToUnits(n('continueBoostSpeed')),
    jumpUp: riseOf(speedToUnits(n('kodeeJumpSpeed')), gravity),
    swarmStart: msToSteps(n('swarmStartMs')),
    swarmStartSpeed: speedToUnits(n('swarmStartSpeed')),
    swarmEvery: Math.max(1, msToSteps(n('swarmStepEveryMs'))),
    threeFrom: n('threeGatesFromRow'),
    ideAt: n('ideAtCorrect'),
    airAt: Math.max(1, n('airAtCorrect')),
    airEvery: Math.max(1, n('airEveryCorrect')),
    lookAhead: px(LOOK_AHEAD_PX),
    clear: px(CLEAR_PX),
  };
}

// ---------------------------------------------------------------- state

const KINDS: readonly PlatformKind[] = ['plain', 'approach', 'exit', 'stair', 'fake', 'continue'];
const PLATE_STATES: readonly PlateState[] = ['idle', 'right', 'wrong', 'faded'];

interface Plat { x: number; y: number; w: number; kind: PlatformKind; gone: boolean; goneAt: number; rowId: number }
interface Plate { x: number; w: number; choice: number; state: PlateState }
interface Row {
  id: number; y: number; pairIndex: number; plates: Plate[]; bulbPlate: number | null;
  /** The bulb is there because this is the pair's first row in the round. */
  first: boolean;
  announced: boolean; announceStep: number; triggered: boolean; triggerStep: number;
}
type Stream = 'rng' | 'pairRng' | 'gateRng' | 'airRng';

interface RunState extends Run {
  cfg: Cfg;
  traps: number[];
  step: number;
  x: number; y: number; vy: number; targetX: number;
  /** Highest feet position ever: the score. */
  bestY: number;
  /** Highest feet position since the start, a grace return or a CONTINUE: camera, fall line, swarm leash. */
  anchorY: number;
  alive: boolean;
  fellAtStep: number | null;
  /** Random streams: platforms, pair order, right plate, fake stairs. */
  rng: number; pairRng: number; gateRng: number; airRng: number;
  genY: number; genCenter: number;
  platforms: Plat[];
  /** Set when a platform was added out of height order; cleared by sortPlats. */
  unsorted: boolean;
  rows: Row[];
  pending: Row | null;
  /** A row is scheduled at the next landing (outside Air). */
  awaiting: boolean;
  nextRowId: number;
  roundPairs: number[]; pairOrder: number[]; pairCursor: number; reusePair: number;
  correct: number; ideUnlocked: boolean; bulbRowsLeft: number;
  /** Pairs (bit per pair index) that already had a row in this round. */
  seenPairs: number;
  airCharge: number; airNeed: number; airActive: boolean; airUntil: number;
  stairNextY: number; stairRow: number; stairTop: number; lastRowFake: boolean; noGateBelow: number;
  swarmOn: boolean; swarmY: number; swarmSpeed: number;
  touchX: number; touchY: number;
  continueUsed: boolean; contGraceUntil: number; allowContinue: boolean;
  events: SimEvent[];
  gateLog: GateLogEntry[];
}

function mix32(a: number): number {
  let t = a | 0;
  t = Math.imul(t ^ (t >>> 16), 0x45d9f3b);
  t = Math.imul(t ^ (t >>> 16), 0x45d9f3b);
  return (t ^ (t >>> 16)) | 0;
}

/** mulberry32 over one of the run's streams. */
function next(s: RunState, stream: Stream): number {
  s[stream] = (s[stream] + 0x6d2b79f5) | 0;
  const r = s[stream];
  let t = Math.imul(r ^ (r >>> 15), 1 | r);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}

function below(s: RunState, stream: Stream, n: number): number {
  return n <= 1 ? 0 : next(s, stream) % n;
}

/** A value between a and b by height: a at 0 px, b from rampPx up. */
function ramp(c: Cfg, a: number, b: number, y: number): number {
  const h = clamp(y >> 8, 0, c.rampPx);
  return a + idiv(Math.imul(b - a, h), c.rampPx);
}

function platWidth(c: Cfg, y: number): number {
  return px(ramp(c, c.wStartPx, c.wEndPx, y));
}

function emit(s: RunState, kind: SimEventKind, rowId?: number): void {
  s.events.push(rowId === undefined ? { kind } : { kind, rowId });
}

function addPlat(s: RunState, x: number, y: number, w: number, kind: PlatformKind, rowId = -1): void {
  const list = s.platforms;
  if (list.length > 0 && list[list.length - 1]!.y > y) s.unsorted = true;
  list.push({ x, y, w, kind, gone: false, goneAt: 0, rowId });
}

function sortPlats(s: RunState): void {
  if (!s.unsorted) return;
  s.unsorted = false;
  s.platforms.sort((a, b) => a.y - b.y); // stable, so the same input gives the same order
}

function retire(s: RunState, p: Plat): void {
  if (p.gone) return;
  p.gone = true;
  p.goneAt = s.step;
}

/** Retires every platform that would overlap a new one at height y spanning x0..x1. */
function clearFor(s: RunState, y: number, x0: number, x1: number): void {
  const c = s.cfg;
  const near = c.thick + c.clear;
  for (const p of s.platforms) {
    if (p.gone || p.y - y >= near || y - p.y >= near) continue;
    if (p.x >= x1 + c.clear || p.x + p.w + c.clear <= x0) continue;
    retire(s, p);
  }
}

/** y, or just under the gate band it would stand in or touch. */
function underBands(s: RunState, y: number): number {
  const c = s.cfg;
  let out = y;
  for (const r of s.rows) {
    if (out > r.y - c.clear && out - c.thick < r.y + c.band + c.clear) out = r.y - c.clear;
  }
  return out;
}

// ---------------------------------------------------------------- generation

/** The vertical span a pending gate row keeps free of other platforms. */
function zoneOf(c: Cfg, row: Row): { lo: number; hi: number } {
  return { lo: row.y - c.approach - c.thick - c.clear, hi: row.y + c.band + c.exitAbove };
}

function genPlainRow(s: RunState): void {
  const c = s.cfg;
  const gap = px(ramp(c, c.gapStartPx, c.gapEndPx, s.genY));
  const y = s.genY + gap;
  const row = s.pending;
  if (row !== null) {
    const z = zoneOf(c, row);
    if (y > z.lo && s.genY < z.hi) {
      // Between the approach and the exits there are no other platforms.
      s.genY = z.hi;
      s.genCenter = c.worldW >> 1;
      return;
    }
  }
  const w = platWidth(c, y);
  const half = w >> 1;
  const shift = below(s, 'rng', Math.imul(c.maxSide, 2) + 1) - c.maxSide;
  const center = clamp(s.genCenter + shift, half, c.worldW - half);
  addPlat(s, center - half, y, w, 'plain');
  if (below(s, 'rng', 100) < c.extraPct) {
    // A second platform in the same row, clear of the first.
    const room = c.worldW - w;
    const pad = px(16);
    let x = below(s, 'rng', room + 1);
    if (x + w + pad > center - half && x < center + half + pad) x = (x + (c.worldW >> 1)) % (room + 1);
    if (x + w + pad <= center - half || x >= center + half + pad) addPlat(s, x, y, w, 'plain');
  }
  s.genY = y;
  s.genCenter = center;
}

function genStairs(s: RunState): void {
  const c = s.cfg;
  const limit = s.anchorY + Math.imul(c.stairEvery, STAIR_ROWS_AHEAD);
  const right = c.airMargin + Math.imul(c.stairsPerRow, c.stairW + c.colGap) - c.colGap;
  while (s.stairNextY <= limit) {
    // A stair row never stands in a gate band: it moves down under it.
    const y = underBands(s, s.stairNextY);
    clearFor(s, y, c.airMargin, right);
    const i = s.stairRow;
    s.stairRow += 1;
    let fake = -1;
    // An invented stair: at most one per row, never in the first row, never two rows in a row.
    if (i > 0 && !s.lastRowFake && i % c.fakeEvery === c.fakeEvery - 1) fake = below(s, 'airRng', c.stairsPerRow);
    for (let col = 0; col < c.stairsPerRow; col += 1) {
      addPlat(s, c.airMargin + Math.imul(col, c.stairW + c.colGap), y, c.stairW, col === fake ? 'fake' : 'stair');
    }
    s.lastRowFake = fake >= 0;
    s.stairTop = y;
    s.stairNextY = y + c.stairEvery;
  }
}

function prune(s: RunState): void {
  const c = s.cfg;
  const floor = s.anchorY - c.fallDepth - px(KEEP_BELOW_PX);
  const keep = s.platforms.filter((p) => p.y >= floor && !(p.gone && s.step - p.goneAt > GONE_STEPS));
  if (keep.length !== s.platforms.length) s.platforms = keep;
  if (s.rows.some((r) => r.triggered && r.y + c.band < floor)) s.rows = s.rows.filter((r) => !r.triggered || r.y + c.band >= floor);
}

function generate(s: RunState): void {
  if (s.airActive) genStairs(s);
  else while (s.genY < s.anchorY + s.cfg.lookAhead) genPlainRow(s);
  sortPlats(s);
  prune(s);
}

// ---------------------------------------------------------------- gate rows

/** Practice rows at the start of every round, before the pack's pairs (pairIndex -1, -2). */
export const TUTORIAL_ROWS = 2;

function nextPair(s: RunState): number {
  if (s.reusePair >= 0) {
    const p = s.reusePair;
    s.reusePair = -1;
    return p;
  }
  if (s.pairCursor >= s.pairOrder.length) {
    const last = s.pairOrder.length > 0 ? s.pairOrder[s.pairOrder.length - 1]! : -1;
    const order = s.roundPairs.slice();
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = below(s, 'pairRng', i + 1);
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    // A new circle does not start with the pair that ended the last one.
    if (order.length > 1 && order[0] === last) {
      order[0] = order[1]!;
      order[1] = last;
    }
    s.pairOrder = order;
    s.pairCursor = 0;
  }
  const p = s.pairOrder[s.pairCursor]!;
  s.pairCursor += 1;
  return p;
}

function createRow(s: RunState, rowY: number): void {
  const c = s.cfg;
  const id = s.nextRowId;
  s.nextRowId += 1;
  // The first TUTORIAL_ROWS rows of a round are practice rows (Luka, 2026-12-06):
  // pairIndex -1 ("select true"), then -2 ("select red"). Two plates, the bulb
  // over the right one; they use no pair of the pack, so the pack's pairs,
  // their order and their first-row bulbs start at row 2 as before. A practice
  // row dropped by Air comes back, since only a passed row counts.
  const tutorial = s.gateLog.length < TUTORIAL_ROWS;
  const pairIndex = tutorial ? -1 - s.gateLog.length : nextPair(s);
  const traps = tutorial ? 1 : clamp(s.traps[pairIndex] ?? 1, 1, 2);
  const rowNo = s.gateLog.length + 1;
  const three = !tutorial && c.threeFrom > 0 && rowNo >= c.threeFrom && traps === 2;
  const count = three ? 3 : 2;
  // The first row's right plate comes from the seed. Every later row mixes in
  // the step and x of the landing that schedules it, so a place remembered
  // from an earlier round of the same seed does not come back.
  if (id > 0) s.gateRng = mix32(s.gateRng ^ mix32(Math.imul(s.step + 1, 0x9e3779b1 | 0) ^ s.x));
  const rightPos = below(s, 'gateRng', count);
  const trapOrder = three ? (below(s, 'gateRng', 2) === 0 ? [1, 2] : [2, 1]) : [traps === 2 ? 1 + below(s, 'gateRng', 2) : 1];
  const w = three ? c.threeW : c.twoW;
  const gap = three ? c.threeGap : c.twoGap;
  const plates: Plate[] = [];
  let t = 0;
  for (let i = 0; i < count; i += 1) {
    const choice = i === rightPos ? 0 : trapOrder[t++]!;
    plates.push({ x: c.gMargin + Math.imul(i, w + gap), w, choice, state: 'idle' });
  }
  let bulbPlate: number | null = null;
  let first = false;
  if (!tutorial) {
    const bit = 1 << (pairIndex & 31);
    first = (s.seenPairs & bit) === 0;
    s.seenPairs |= bit;
  }
  if (tutorial || first) {
    bulbPlate = rightPos;
  } else if (s.bulbRowsLeft > 0) {
    bulbPlate = rightPos;
    s.bulbRowsLeft -= 1;
  }
  const row: Row = { id, y: rowY, pairIndex, plates, bulbPlate, first, announced: false, announceStep: -1, triggered: false, triggerStep: -1 };
  s.rows.push(row);
  s.pending = row;

  const z = zoneOf(c, row);
  for (const p of s.platforms) {
    if (p.y > z.lo && p.y < z.hi + c.thick + c.clear && p.kind !== 'continue') retire(s, p);
  }
  if (s.genY > z.lo && s.genY < z.hi) {
    s.genY = z.hi;
    s.genCenter = c.worldW >> 1;
  }
  addPlat(s, (c.worldW - c.approachW) >> 1, rowY - c.approach, c.approachW, 'approach', id);
  const exitY = rowY + c.band + c.exitAbove;
  const exitW = platWidth(c, exitY);
  for (const p of plates) addPlat(s, p.x + ((p.w - exitW) >> 1), exitY, exitW, 'exit', id);
  sortPlats(s);
  announce(s);
}

function announce(s: RunState): void {
  const row = s.pending;
  if (row !== null && !row.announced && row.y - s.y <= s.cfg.announceAt) {
    row.announced = true;
    row.announceStep = s.step;
  }
}

/** Drops the pending row (Air starts): its pair and bulb go to the next row. */
function dropPending(s: RunState): void {
  const row = s.pending;
  if (row === null) return;
  s.pending = null;
  // A practice row (pairIndex < 0) is made again from the gate count; it holds no pair or bulb.
  if (row.pairIndex < 0) {
    s.rows = s.rows.filter((r) => r !== row);
    for (const p of s.platforms) if (p.rowId === row.id) retire(s, p);
    return;
  }
  s.reusePair = row.pairIndex;
  if (row.first) s.seenPairs &= ~(1 << (row.pairIndex & 31));
  else if (row.bulbPlate !== null) s.bulbRowsLeft += 1;
  s.rows = s.rows.filter((r) => r !== row);
  for (const p of s.platforms) if (p.rowId === row.id) retire(s, p);
}

function plateAt(s: RunState, row: Row): number {
  const gap = row.plates.length === 3 ? s.cfg.threeGap : s.cfg.twoGap;
  for (let i = 0; i < row.plates.length - 1; i += 1) {
    const p = row.plates[i]!;
    // A center exactly on the border belongs to the left plate.
    if (s.x <= p.x + p.w + (gap >> 1)) return i;
  }
  return row.plates.length - 1;
}

function trigger(s: RunState, row: Row, lineY: number): void {
  const c = s.cfg;
  const pos = plateAt(s, row);
  const plate = row.plates[pos]!;
  const right = plate.choice === 0;
  row.triggered = true;
  row.triggerStep = s.step;
  if (!row.announced) {
    row.announced = true;
    row.announceStep = s.step;
  }
  row.plates.forEach((p, i) => {
    p.state = i === pos ? (right ? 'right' : 'wrong') : 'faded';
  });
  s.y = lineY;
  // The exit above the chosen plate counts as the highest platform touched: a
  // grace return never goes back under a used row, where no jump reaches it.
  const exitY = row.y + c.band + c.exitAbove;
  if (exitY >= s.touchY) {
    const exitW = platWidth(c, exitY);
    s.touchY = exitY;
    s.touchX = plate.x + ((plate.w - exitW) >> 1) + (exitW >> 1);
  }
  if (right) {
    s.vy = c.launch;
    s.correct += 1;
    if (s.airCharge < s.airNeed) s.airCharge += 1;
    if (!s.ideUnlocked && s.correct >= c.ideAt) {
      s.ideUnlocked = true;
      s.bulbRowsLeft += c.hintUnlock;
    }
    if (s.swarmOn) s.swarmY = Math.min(s.swarmY, s.anchorY - c.leash);
    emit(s, 'hit', row.id);
    emit(s, 'launch', row.id);
  } else {
    s.vy = c.jumpVel;
    if (s.swarmOn) s.swarmY += c.wrongJump;
    if (s.ideUnlocked && s.bulbRowsLeft < c.hintWrong) s.bulbRowsLeft = c.hintWrong;
    emit(s, 'miss', row.id);
  }
  s.gateLog.push({
    rowId: row.id, pairIndex: row.pairIndex, plates: row.plates.length, bulb: row.bulbPlate !== null,
    choice: plate.choice, right, announceStep: row.announceStep, triggerStep: row.triggerStep,
  });
  s.pending = null;
  s.awaiting = true;
}

// ---------------------------------------------------------------- Air

function startAir(s: RunState): void {
  const c = s.cfg;
  if (s.airActive || s.airCharge < s.airNeed) return;
  s.airActive = true;
  s.airUntil = s.step + c.airSteps;
  s.airCharge = 0;
  s.airNeed = c.airEvery;
  emit(s, 'airStart');
  dropPending(s);
  s.awaiting = true;
  // The agents build above Kodee: what was above him goes away.
  for (const p of s.platforms) if (p.y > s.y && p.kind !== 'continue') retire(s, p);
  // The first stair row is at Kodee's feet, so he lands on it rising or falling.
  s.stairNextY = s.y;
  s.stairRow = 0;
  s.lastRowFake = false;
  genStairs(s);
  sortPlats(s);
}

function endAir(s: RunState): void {
  s.airActive = false;
  s.genY = s.stairTop;
  s.genCenter = s.cfg.worldW >> 1;
  s.noGateBelow = s.anchorY + s.cfg.noGateAfter;
  emit(s, 'airEnd');
}

// ---------------------------------------------------------------- run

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

/**
 * The highest height in lines a run of `steps` steps can reach. Feet rise at
 * most by the fastest upward speed per step: a gate launch, an Air stair or a
 * jump, whichever is largest.
 */
export function maxHeight(steps: number, config: SimConfig): number {
  const c = toCfg(config);
  const v = Math.max(c.jumpVel, c.launch, c.stairVel, c.contBoost);
  const n = Math.max(0, steps | 0);
  const pxUp = Math.imul(v >> 8, n) + (Math.imul(v & 255, n) >> 8) + 1;
  return idiv(pxUp, Math.max(1, c.line >> 8)) + 1;
}

export function createRun(round: RoundRef, shape: PackShape, config: SimConfig): Run {
  const c = toCfg(config);
  const seed = round.seed | 0;
  const traps = shape.trapsPerPair.length > 0 ? shape.trapsPerPair.map((t) => t | 0) : [1];
  const s: RunState = {
    __run: true,
    cfg: c,
    traps,
    step: 0,
    x: c.worldW >> 1, y: 0, vy: c.jumpVel, targetX: clamp(Math.imul((MOVE_MAX + 1) >> 1, MOVE_SCALE), c.minX, c.maxX),
    bestY: 0, anchorY: 0,
    alive: true,
    fellAtStep: null,
    rng: seed, pairRng: mix32(seed ^ 0x5bd1e995), gateRng: mix32(seed ^ 0x27d4eb2f), airRng: mix32(seed ^ 0x165667b1),
    genY: 0, genCenter: c.worldW >> 1,
    platforms: [],
    unsorted: false,
    rows: [],
    pending: null,
    awaiting: false,
    nextRowId: 0,
    roundPairs: [], pairOrder: [], pairCursor: 0, reusePair: -1,
    // The bulb stands on the first row of every pair in the round (Luka, 2026-12-06), so the
    // first time shows the right answer and the next time tests it; IDE rows come on top.
    correct: 0, ideUnlocked: false, bulbRowsLeft: 0, seenPairs: 0,
    airCharge: 0, airNeed: c.airAt, airActive: false, airUntil: 0,
    stairNextY: 0, stairRow: 0, stairTop: 0, lastRowFake: false, noGateBelow: 0,
    swarmOn: false, swarmY: 0, swarmSpeed: 0,
    touchX: c.worldW >> 1, touchY: 0,
    continueUsed: false, contGraceUntil: 0, allowContinue: true,
    events: [],
    gateLog: [],
  };
  // The round uses pairsPerRound pairs of the pack, chosen by the seed; fewer pairs repeat.
  const all = traps.map((_, i) => i);
  for (let i = all.length - 1; i > 0; i -= 1) {
    const j = below(s, 'pairRng', i + 1);
    const t = all[i]!;
    all[i] = all[j]!;
    all[j] = t;
  }
  s.roundPairs = all.slice(0, Math.min(all.length, c.pairsPerRound));
  addPlat(s, 0, 0, c.worldW, 'plain');
  createRow(s, c.firstAt);
  generate(s);
  return s;
}

/**
 * Which of two platforms at the same height the feet take: an Air stair first,
 * then any other real platform, an invented stair last.
 */
function landRank(p: Plat): number {
  return p.kind === 'fake' ? 0 : p.kind === 'stair' ? 2 : 1;
}

function land(s: RunState, p: Plat): void {
  const c = s.cfg;
  if (p.kind === 'fake') {
    // An invented stair breaks under the feet; Kodee keeps falling.
    retire(s, p);
    emit(s, 'fakeBreak');
    return;
  }
  s.y = p.y;
  s.vy = p.kind === 'stair' ? c.stairVel : c.jumpVel;
  if (p.y >= s.touchY) {
    s.touchY = p.y;
    s.touchX = p.x + (p.w >> 1);
  }
  emit(s, 'land');
  if (s.awaiting && !s.airActive) {
    s.awaiting = false;
    createRow(s, Math.max(p.y + c.every, s.noGateBelow));
  }
}

function end(s: RunState): void {
  s.alive = false;
  s.fellAtStep = s.step;
  emit(s, 'fell');
}

/**
 * The first 15 s: a fall puts Kodee back on the highest platform he touched,
 * standing there until the next MOVE. If that platform is gone (an Air start
 * took it), he goes to the highest real platform below it, nearest to where
 * it stood; if there is none, onto a safe platform at its height.
 */
function graceReturn(s: RunState): void {
  const c = s.cfg;
  let x = clamp(s.touchX, c.minX, c.maxX);
  let y = s.touchY;
  let best: Plat | null = null;
  let bestD = 0;
  for (const p of s.platforms) {
    if (p.gone || p.kind === 'fake' || p.y > y) continue;
    const d = Math.abs(clamp(x, p.x, p.x + p.w) - x);
    if (best === null || p.y > best.y || (p.y === best.y && d < bestD)) {
      best = p;
      bestD = d;
    }
  }
  if (best === null) {
    addSafe(s, x, y);
  } else {
    y = best.y;
    if (bestD >= c.feetReach) x = clamp(best.x + (best.w >> 1), c.minX, c.maxX);
  }
  s.x = x;
  s.targetX = x;
  s.y = y;
  s.vy = takeOff(s);
  s.anchorY = y;
  s.touchY = y;
  s.touchX = x;
  if (s.swarmOn && s.swarmY > s.anchorY - c.leash) s.swarmY = s.anchorY - c.leash;
  emit(s, 'land');
  // The phone keeps its own target; it takes Kodee's new place from this event.
  emit(s, 'return');
  if (s.vy === c.contBoost) emit(s, 'launch');
}

/**
 * The jump after a return or a CONTINUE (Luka, 2026-12-06): when no real
 * platform above Kodee is within a plain jump, he gets a boost (continue
 * boostSpeed), so he is never left on a platform with nowhere to go.
 */
function takeOff(s: RunState): number {
  const c = s.cfg;
  for (const p of s.platforms) {
    if (p.gone || p.kind === 'fake') continue;
    if (p.y > s.y && p.y - s.y <= c.jumpUp) return c.jumpVel;
  }
  return c.contBoost;
}

/** A safe platform (CONTINUE width) centred on x at height y. */
function addSafe(s: RunState, x: number, y: number): void {
  const c = s.cfg;
  const left = clamp(x - (c.safeW >> 1), 0, c.worldW - c.safeW);
  clearFor(s, y, left, left + c.safeW);
  addPlat(s, left, y, c.safeW, 'continue');
  sortPlats(s);
}

function applyContinue(s: RunState): void {
  const c = s.cfg;
  s.continueUsed = true;
  s.alive = true;
  s.fellAtStep = null;
  // Kodee continues from the height of the fall. Under the exits of a used
  // gate row no jump reaches them any more (the row works once), so there he
  // continues from the height of those exits.
  for (const r of s.rows) {
    const exitY = r.y + c.band + c.exitAbove;
    if (r.triggered && s.y < exitY) s.y = exitY;
  }
  s.y = underBands(s, s.y);
  const half = c.safeW >> 1;
  const x = clamp(s.x - half, 0, c.worldW - c.safeW);
  addSafe(s, s.x, s.y);
  s.vy = takeOff(s);
  s.anchorY = s.y;
  s.touchY = s.y;
  s.touchX = x + half;
  if (s.swarmOn) s.swarmY = s.anchorY - c.leash;
  // The protection after a revive (continue graceMs, 7 s): the swarm does not
  // touch him, and a fall puts him back as in the first 15 s.
  s.contGraceUntil = s.step + 1 + c.contGraceSteps;
  emit(s, 'continue');
  if (s.vy === c.contBoost) emit(s, 'launch');
}

export function step(run: Run, inputsForThisStep: readonly Input[]): void {
  const s = run as RunState;
  const c = s.cfg;
  s.events = [];
  if (!s.alive) {
    // CONTINUE acts only in the step of the fall; this run fell earlier.
    s.step += 1;
    return;
  }
  const k = s.step;
  let power = false;
  let wantContinue = false;
  for (const input of inputsForThisStep) {
    const kind = input[1];
    const value = input[2];
    if (kind === KIND_MOVE) s.targetX = clamp(Math.imul(clamp(value, 0, MOVE_MAX), MOVE_SCALE), c.minX, c.maxX);
    else if (kind === KIND_POWER && value === POWER_AIR) power = true;
    else if (kind === KIND_CONTINUE && value === 0) wantContinue = true;
    // Other power numbers do not exist in this version and are skipped.
  }
  if (s.airActive && k >= s.airUntil) endAir(s);
  if (power) startAir(s);

  // Steering toward the target, at most steerSpeed, between the walls.
  s.x = clamp(s.x + clamp(s.targetX - s.x, -c.steer, c.steer), c.minX, c.maxX);

  // Vertical motion with the step's average speed, so jump heights come out exact.
  const prevY = s.y;
  s.y += s.vy - c.halfG;
  s.vy -= c.gravity;
  if (s.vy < -c.maxFall) s.vy = -c.maxFall;

  if (s.y < prevY) {
    let hit: Plat | null = null;
    for (const p of s.platforms) {
      if (p.gone || prevY < p.y || s.y > p.y) continue;
      if (s.x + c.feetReach <= p.x || s.x - c.feetReach >= p.x + p.w) continue;
      if (hit === null || p.y > hit.y || (p.y === hit.y && landRank(p) > landRank(hit))) hit = p;
    }
    if (hit !== null) land(s, hit);
  } else if (s.pending !== null) {
    const lineY = s.pending.y + c.trig;
    if (prevY < lineY && s.y >= lineY) trigger(s, s.pending, lineY);
  }

  if (s.y > s.anchorY) s.anchorY = s.y;
  if (s.y > s.bestY) s.bestY = s.y;
  generate(s);
  announce(s);

  // The swarm: starts after swarmStartMs, speeds up in steps, keeps a leash.
  if (k >= c.swarmStart) {
    const speed = Math.min(c.swarmMax, c.swarmStartSpeed + Math.imul(c.swarmUp, idiv(k - c.swarmStart, c.swarmEvery)));
    if (!s.swarmOn) {
      s.swarmOn = true;
      s.swarmY = s.anchorY - c.leash;
    } else if (speed > s.swarmSpeed) {
      emit(s, 'swarmUp');
    }
    s.swarmSpeed = speed;
    s.swarmY += speed;
    if (s.swarmY < s.anchorY - c.leash) s.swarmY = s.anchorY - c.leash;
  }

  const inGrace = k < c.graceSteps || k < s.contGraceUntil;
  if (s.y < s.anchorY - c.fallDepth) {
    if (inGrace) {
      graceReturn(s);
    } else {
      end(s);
    }
  } else if (s.swarmOn && s.swarmY >= s.y && !inGrace && k >= s.contGraceUntil) {
    end(s);
  }

  // CONTINUE: only in the step of the fall, after its physics, once per run.
  if (!s.alive && wantContinue && s.allowContinue && !s.continueUsed && s.fellAtStep === k) applyContinue(s);
  s.step += 1;
}

function hashOf(s: RunState): string {
  let h = 0x811c9dc5 | 0;
  const put = (v: number): void => {
    h = Math.imul(h ^ (v | 0), 0x01000193);
  };
  for (const v of [
    s.step, s.x, s.y, s.vy, s.targetX, s.bestY, s.anchorY, s.alive ? 1 : 0, s.fellAtStep ?? -1,
    s.rng, s.pairRng, s.gateRng, s.airRng, s.genY, s.genCenter,
    s.pending ? s.pending.id : -1, s.awaiting ? 1 : 0, s.nextRowId, s.pairCursor, s.reusePair,
    s.correct, s.ideUnlocked ? 1 : 0, s.bulbRowsLeft, s.seenPairs,
    s.airCharge, s.airNeed, s.airActive ? 1 : 0, s.airUntil, s.stairNextY, s.stairRow, s.stairTop, s.lastRowFake ? 1 : 0, s.noGateBelow,
    s.swarmOn ? 1 : 0, s.swarmY, s.swarmSpeed, s.touchX, s.touchY, s.continueUsed ? 1 : 0, s.contGraceUntil,
    s.gateLog.length, s.platforms.length, s.rows.length, s.roundPairs.length, s.pairOrder.length,
  ]) put(v);
  for (const v of s.roundPairs) put(v);
  for (const v of s.pairOrder) put(v);
  for (const p of s.platforms) {
    put(p.x); put(p.y); put(p.w); put(KINDS.indexOf(p.kind)); put(p.gone ? 1 : 0); put(p.goneAt); put(p.rowId);
  }
  for (const r of s.rows) {
    put(r.id); put(r.y); put(r.pairIndex); put(r.bulbPlate ?? -1); put(r.first ? 1 : 0); put(r.announced ? 1 : 0); put(r.announceStep);
    put(r.triggered ? 1 : 0); put(r.triggerStep);
    for (const p of r.plates) {
      put(p.x); put(p.w); put(p.choice); put(PLATE_STATES.indexOf(p.state));
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function lines(s: RunState): number {
  return idiv(s.bestY, s.cfg.line);
}

export function view(run: Run): View {
  const s = run as RunState;
  const c = s.cfg;
  const pending = s.pending;
  let swarm: ViewSwarm | null = null;
  if (s.swarmOn) {
    // The next step to run is s.step; the speed rises in a step k with
    // (k - swarmStart) a multiple of swarmEvery. 1 = the next step speeds up.
    const since = (s.step - c.swarmStart) % c.swarmEvery;
    swarm = { y: s.swarmY, speed: s.swarmSpeed, nextStepIn: s.swarmSpeed >= c.swarmMax ? 0 : since === 0 ? 1 : c.swarmEvery - since + 1 };
  }
  return {
    step: s.step,
    height: lines(s),
    alive: s.alive,
    x: s.x,
    y: s.y,
    vy: s.vy,
    bestY: s.anchorY,
    platforms: s.platforms.map((p) => ({ x: p.x, y: p.y, w: p.w, kind: p.kind, gone: p.gone })),
    worldW: c.worldW,
    unit: UNIT,
    playerHalfW: c.halfW,
    gateRows: s.rows.map((r) => ({
      id: r.id, y: r.y, bandH: c.band, pairIndex: r.pairIndex,
      plates: r.plates.map((p) => ({ x: p.x, w: p.w, choice: p.choice, state: p.state })),
      bulbPlate: r.bulbPlate, announced: r.announced,
    })),
    announce: pending !== null && pending.announced
      ? { rowId: pending.id, pairIndex: pending.pairIndex, choices: pending.plates.map((p) => p.choice) }
      : null,
    swarm,
    graceLeft: Math.max(0, c.graceSteps - s.step, s.contGraceUntil - s.step),
    ide: { bulbRowsLeft: s.bulbRowsLeft },
    air: { charge: s.airCharge, need: s.airNeed, activeSteps: s.airActive ? Math.max(0, s.airUntil - s.step) : 0 },
    events: s.events.slice(),
    gateLog: s.gateLog.slice(),
    continueUsed: s.continueUsed,
    swarmSteps: s.swarmOn ? s.step - c.swarmStart : -1,
  };
}

export function result(run: Run): Result {
  const s = run as RunState;
  return { height: lines(s), hash: hashOf(s), steps: s.step, alive: s.alive, fellAtStep: s.fellAtStep };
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
  inputs: readonly Input[], steps: number, canContinue: boolean,
): Result {
  const run = createRun(round, shape, config);
  (run as RunState).allowContinue = canContinue;
  advance(run, inputs, steps);
  return result(run);
}

export function restore(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number): Run {
  const run = createRun(round, shape, config);
  advance(run, inputs, steps);
  return run;
}
