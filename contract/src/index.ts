// The message descriptions from docs/ugovor.md, as code. Server, phone, iPad
// page and panel import everything shared from here and never retype it.
// Change this file only together with docs/ugovor.md.
import { Type, type Static, type TSchema } from '@sinclair/typebox';

export const CONTRACT_VERSION = 5;

export const HEADER_SIM_VERSION = 'X-Sim-Version';
export const HEADER_CONTRACT_VERSION = 'X-Contract-Version';
export const HEADER_DISPLAY_KEY = 'X-Display-Key';

// Limits (ugovor, section 1)
export const MAX_STEPS = 36000;
export const MAX_INPUTS = 36000;
/** 36000 inputs of at most 16 JSON bytes each, plus the rest of the run (contract v4). */
export const RUN_BODY_LIMIT = 640 * 1024;
export const SMALL_BODY_LIMIT = 2 * 1024;
/** Letters (Latin with Serbian letters, Cyrillic), digits, space, "-" and "_". No \p{..}: it needs the u flag. */
export const NICK_PATTERN = '^[A-Za-z0-9 _\\-ČĆŽŠĐčćžšđЀ-ӿ]{1,16}$';
export const NICK_RE = new RegExp(NICK_PATTERN);
/** The recorder writes at most one MOVE every this many steps (contract v4: every step, so steering has no lag). */
export const MOVE_EVERY_STEPS = 1;
/** The phone waits at most this long for one request (ugovor, section 1). */
export const REQUEST_TIMEOUT_MS = 8000;
export const RETRY_DELAYS_SEC = [1, 2, 4, 8, 15] as const;

export const INPUT_MOVE = 1;
export const INPUT_POWER = 2;
export const INPUT_CONTINUE = 3;
export const MOVE_MAX = 1023;

/**
 * JSON with object keys sorted at every depth and no spaces. Used for
 * configHash and for deciding whether two request bodies are "the same".
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** Inputs must be ordered by step and lie in 0 .. steps - 1 (ugovor, section 4). */
export function inputsInOrder(inputs: readonly (readonly number[])[], steps: number): boolean {
  let last = 0;
  for (const input of inputs) {
    const s = input[0]!;
    if (s < last || s >= steps) return false;
    last = s;
  }
  return true;
}

const strict = { additionalProperties: false } as const;
const Uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const Hex8 = Type.String({ pattern: '^[0-9a-f]{8}$' });
const Int = (opts: object = {}) => Type.Integer({ minimum: -2147483648, maximum: 2147483647, ...opts });
const Nick = Type.String({ pattern: NICK_PATTERN });
const Verify = Type.Union([Type.Literal('replay'), Type.Literal('bounds'), Type.Literal('none')]);
const Why = Type.Union([
  Type.Literal('old_event'), Type.Literal('late'), Type.Literal('old_version'),
  Type.Literal('permit_invalid'), Type.Literal('needs_bank'), Type.Null(),
]);

export const ErrorBody = Type.Object({
  error: Type.String(),
  message: Type.String(),
}, { additionalProperties: true });
export type ErrorBody = Static<typeof ErrorBody>;

// Section 3
export const RoundDescriptor = Type.Object({
  epoch: Type.Integer({ minimum: 1 }),
  hour: Type.Integer({ minimum: 0 }),
  variant: Type.Integer({ minimum: 0 }),
  seed: Type.Integer({ minimum: 0, maximum: 4294967295 }),
  simVersion: Type.Integer({ minimum: 1 }),
  packId: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }),
  packHash: Hex8,
  configHash: Hex8,
  sig: Type.String({ pattern: '^[0-9a-f]{64}$' }),
}, strict);
export type RoundDescriptor = Static<typeof RoundDescriptor>;

export const RoundConfig = Type.Object({
  difficulty: Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(3)]),
  reviveEnabled: Type.Boolean(),
  bankRequired: Type.Boolean(),
  bankSymbols: Type.Integer({ minimum: 1 }),
  sim: Type.Record(Type.String(), Type.Integer()),
}, strict);
export type RoundConfig = Static<typeof RoundConfig>;

export const RoundResponse = Type.Object({
  round: RoundDescriptor,
  config: RoundConfig,
  packUrl: Type.String(),
  hourClosesInSec: Type.Integer({ minimum: 0 }),
  nick: Type.Union([Nick, Type.Null()]),
}, strict);
export type RoundResponse = Static<typeof RoundResponse>;

export const RoundQuery = Type.Object({ player: Uuid }, strict);

// Section 4
export const InputTuple = Type.Tuple([Int({ minimum: 0 }), Int(), Int()]);
export const RunRequest = Type.Object({
  runId: Uuid,
  playerId: Uuid,
  nick: Nick,
  round: RoundDescriptor,
  steps: Type.Integer({ minimum: 1, maximum: MAX_STEPS }),
  inputs: Type.Array(InputTuple, { maxItems: MAX_INPUTS }),
  claim: Type.Object({ height: Type.Integer({ minimum: 0 }), hash: Hex8 }, strict),
  permit: Type.Optional(Type.Object({
    kind: Type.Literal('revive'), // contract v3: no 'life' permits
    id: Uuid,
  }, strict)),
}, strict);
export type RunRequest = Static<typeof RunRequest>;

export const RunResponse = Type.Object({
  runId: Uuid,
  status: Type.Literal('accepted'),
  height: Type.Integer({ minimum: 0 }),
  verify: Verify,
  mismatch: Type.Boolean(),
  permitUsed: Type.Boolean(),
  epoch: Type.Integer(),
  hour: Type.Integer(),
  onTable: Type.Boolean(),
  why: Why,
}, strict);
export type RunResponse = Static<typeof RunResponse>;

const TableRow = Type.Object({ rank: Type.Integer(), nick: Type.String(), height: Type.Integer(), verify: Verify }, strict);
const Record_ = Type.Union([Type.Object({ nick: Type.String(), height: Type.Integer(), verify: Verify }, strict), Type.Null()]);

// Section 7
export const TabletResponse = Type.Object({
  v: Type.Integer(),
  verifyMode: Type.Union([Type.Literal('replay'), Type.Literal('lenient')]),
  event: Type.Object({ name: Type.String(), prizes: Type.String() }, strict),
  joinUrl: Type.String(),
  hour: Type.Object({ hour: Type.Integer(), label: Type.String(), closesInSec: Type.Integer() }, strict),
  bank: Type.Object({
    required: Type.Boolean(),
    symbols: Type.Integer(),
    code: Type.Union([Type.Array(Type.Integer()), Type.Null()]),
    changesInSec: Type.Integer(),
  }, strict),
  tower: Type.Array(Type.Object({ nick: Type.String(), height: Type.Integer() }, strict)),
  table: Type.Array(TableRow),
  recruiters: Type.Array(Type.Object({ rank: Type.Integer(), nick: Type.String(), count: Type.Integer() }, strict)),
  record: Record_,
  stats: Type.Object({ playingNow: Type.Integer(), playersThisHour: Type.Integer() }, strict),
}, strict);
export type TabletResponse = Static<typeof TabletResponse>;

// Section 8 (only GET /api/op/state is in task 04; sign-in, admins and iPad links in task 10)
export const TabletLink = Type.Object({ id: Type.String(), label: Type.String(), url: Type.String() }, strict);
export type TabletLink = Static<typeof TabletLink>;
export const OpMe = Type.Object({ email: Type.String(), owner: Type.Boolean() }, strict);
export type OpMe = Static<typeof OpMe>;
export const OpStateResponse = Type.Object({
  /** Only with an admin sign-in; the read-only machine view (OPERATOR_KEY) leaves it out. */
  me: Type.Optional(OpMe),
  /** Only with an admin sign-in: every iPad link that is not revoked, newest first. */
  tabletLinks: Type.Optional(Type.Array(TabletLink)),
  settings: Type.Object({
    eventName: Type.String(), prizes: Type.String(),
    difficulty: Type.Integer(), packId: Type.String(),
    reviveEnabled: Type.Boolean(), bankRequired: Type.Boolean(),
  }, strict),
  packs: Type.Array(Type.Object({ packId: Type.String(), title: Type.String() }, strict)),
  /** The newest active iPad link; null for the machine view or when every link is revoked. */
  tabletUrl: Type.Union([Type.String(), Type.Null()]),
  stats: Type.Object({
    playersTotal: Type.Integer(), runsTotal: Type.Integer(), runsThisHour: Type.Integer(),
    recruitsTotal: Type.Integer(), banksThisHour: Type.Integer(), mismatches: Type.Integer(),
    notReplayed: Type.Integer(), lateRuns: Type.Integer(), playingNow: Type.Integer(),
    rejectedSinceStart: Type.Integer(),
  }, strict),
  hours: Type.Array(Type.Object({
    hour: Type.Integer(), label: Type.String(), final: Type.Boolean(),
    winner: Type.Union([Type.Object({ playerId: Uuid, nick: Type.String(), height: Type.Integer() }, strict), Type.Null()]),
    top: Record_,
  }, strict)),
  server: Type.Object({
    epoch: Type.Integer(), simVersion: Type.Integer(), contractVersion: Type.Integer(),
    verifyMode: Type.Union([Type.Literal('replay'), Type.Literal('lenient')]),
    startedSecAgo: Type.Integer(), restarts: Type.Integer(), events: Type.Integer(),
  }, strict),
}, strict);
export type OpStateResponse = Static<typeof OpStateResponse>;

export const AdminsResponse = Type.Object({
  admins: Type.Array(Type.Object({ email: Type.String(), owner: Type.Boolean(), signedIn: Type.Boolean() }, strict)),
}, strict);
export type AdminsResponse = Static<typeof AdminsResponse>;
export const AdminBody = Type.Object({ email: Type.String({ minLength: 3, maxLength: 254 }) }, strict);
export type AdminBody = Static<typeof AdminBody>;
export const LinkBody = Type.Object({ label: Type.String({ minLength: 1, maxLength: 40 }) }, strict);
export type LinkBody = Static<typeof LinkBody>;
export const RevokeLinkBody = Type.Object({ id: Type.String({ pattern: '^[0-9a-f]{32}$' }) }, strict);
export type RevokeLinkBody = Static<typeof RevokeLinkBody>;

// Section 12
export const HealthResponse = Type.Object({
  ok: Type.Boolean(),
  simVersion: Type.Integer(),
  contractVersion: Type.Integer(),
  commit: Type.String(),
  startedSecAgo: Type.Integer(),
  events: Type.Integer(),
}, strict);
export type HealthResponse = Static<typeof HealthResponse>;

// Section 9
const Chip = Type.Object({
  chip: Type.Optional(Type.String({ maxLength: 6 })),
  icon: Type.Optional(Type.String()),
}, strict);
export const Pack = Type.Object({
  formatVersion: Type.Literal(1),
  packId: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }),
  title: Type.String(),
  lang: Type.String(),
  pairs: Type.Array(Type.Object({
    id: Type.String({ pattern: '^[a-z0-9-]+$' }),
    enemy: Type.Object({ icon: Type.String(), label: Type.String({ maxLength: 12 }) }, strict),
    right: Chip,
    traps: Type.Array(Type.Object({
      chip: Type.Optional(Type.String({ maxLength: 6 })),
      icon: Type.Optional(Type.String()),
      why: Type.String({ maxLength: 80 }),
    }, strict), { minItems: 1, maxItems: 2 }),
    fixed: Type.String({ maxLength: 24 }),
    ask: Type.String({ maxLength: 60 }),
  }, strict), { minItems: 1, maxItems: 20 }),
}, strict);
export type Pack = Static<typeof Pack>;

export type { Static, TSchema };
