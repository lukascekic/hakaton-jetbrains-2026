// Deterministic players for tests. Every 6 steps a bot writes a MOVE, the way
// the recorder on the phone would: toward the nearest platform above the one
// it last landed on, and through a gate row toward the plate it picked.
//
// Bots (order 05-1, point 8):
//   (a) idle     - touches nothing, writes no input at all;
//   (b) random   - picks a plate at random, from its own seed;
//   (c) right    - always picks the right plate (the default);
//   (d) memory   - picks the place that was right in an earlier round of the
//                  same seed (pass `remember`), random where it has no memory;
//   (e) air      - any of the above, plus POWER 1 as soon as Air is charged.
import {
  createRun, result, step, view,
  type GateLogEntry, type Input, type PackShape, type Result, type RoundRef, type SimConfig, type View, type ViewGateRow,
} from '../src/index';

export type BotPick = 'right' | 'random' | 'memory';

export interface BotOptions {
  /** How the bot chooses a plate. Default 'right'. */
  pick?: BotPick;
  /** (a): write no input at all. */
  idle?: boolean;
  /** (e): POWER 1 as soon as Air is charged. */
  air?: boolean;
  /** Seed of the bot's own choices (random, and memory without memory). */
  seed?: number;
  /** For 'memory': the right plate position per row number (0-based), from an earlier round. */
  remember?: readonly number[];
  /** Steer onto invented Air stairs too (a player who does not review the agents' work). */
  trustFakes?: boolean;
  /** Called with the view before every step and once at the end. */
  watch?: (v: View) => void;
}

export interface BotRun {
  inputs: Input[];
  steps: number;
  result: Result;
  log: GateLogEntry[];
  /** Right plate position per passed row, in order. */
  rights: number[];
}

const PX = 256;

function random(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const centerOf = (p: { x: number; w: number }): number => p.x + (p.w >> 1);
const toMove = (x: number): number => Math.max(0, Math.min(1023, Math.round(x / 90)));

export function botRun(round: RoundRef, shape: PackShape, config: SimConfig, maxSteps: number, options: BotOptions = {}): BotRun {
  const pick = options.pick ?? 'right';
  const rand = random(options.seed ?? 12345);
  const run = createRun(round, shape, config);
  const inputs: Input[] = [];
  const chosen = new Map<number, number>();
  const rightOf = new Map<number, number>();
  let rowNo = 0;
  let k = 0;
  let lastLand = 0;

  const choose = (row: ViewGateRow): number => {
    let c = chosen.get(row.id);
    if (c === undefined) {
      const right = row.plates.findIndex((p) => p.choice === 0);
      rightOf.set(row.id, right);
      const memory = options.remember?.[rowNo];
      if (pick === 'right') c = right;
      else if (pick === 'memory' && memory !== undefined) c = Math.min(memory, row.plates.length - 1);
      else c = rand() % row.plates.length;
      chosen.set(row.id, c);
      rowNo += 1;
    }
    return c;
  };

  for (; k < maxSteps; k += 1) {
    const v = view(run);
    options.watch?.(v);
    if (!v.alive) break;
    const live = v.platforms.filter((p) => !p.gone && (options.trustFakes || p.kind !== 'fake'));
    if (v.events.some((e) => e.kind === 'land' || e.kind === 'continue')) lastLand = v.y;
    const now: Input[] = [];
    if (!options.idle && k % 6 === 0) {
      // After a launch the platforms near the top of the flight are the ones to land on.
      const ref = Math.max(lastLand, v.bestY - 200 * PX);
      const above = live.filter((p) => p.y > ref);
      const lowest = above.reduce((m, p) => Math.min(m, p.y), Infinity);
      const nextRow = above.filter((p) => p.y === lowest);
      const near = nextRow.length > 0
        ? nextRow.reduce((b, p) => (Math.abs(centerOf(p) - v.x) < Math.abs(centerOf(b) - v.x) ? p : b))
        : v.platforms[v.platforms.length - 1]!;
      let target = centerOf(near);
      const row = v.gateRows.find((r) => r.plates.every((p) => p.state === 'idle'));
      if (row) {
        const trig = row.y + 46 * PX;
        const plate = row.plates[choose(row)]!;
        if (lastLand >= trig - 130 * PX && lastLand < trig && v.y < trig) {
          target = centerOf(plate);
        } else if (near.kind === 'approach') {
          // Land on the side of the approach nearest the chosen plate.
          target = Math.max(near.x + 16 * PX, Math.min(near.x + near.w - 16 * PX, centerOf(plate)));
        }
      }
      now.push([k, 1, toMove(target)]);
    }
    if (options.air && v.air.activeSteps === 0 && v.air.charge >= v.air.need) now.push([k, 2, 1]);
    for (const x of now) inputs.push(x);
    step(run, now);
  }
  const end = view(run);
  if (k === maxSteps) options.watch?.(end);
  const rights = end.gateLog.map((e) => rightOf.get(e.rowId) ?? 0);
  return { inputs, steps: k, result: result(run), log: end.gateLog.slice(), rights };
}
