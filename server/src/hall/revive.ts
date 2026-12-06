// Revive by a recruit (docs/ugovor.md, section 6): the rules, without HTTP
// and without storage. A route does the shape, signature and rate checks,
// calls a decide function, and on success records one event; applyHallEvent
// is the only function that changes HallState, at start and while running.
//
// States: open -> claimed -> ready -> used. From open and claimed a revive
// expires 600 s after it was opened, or at an event reset. Never backwards.
import type { StoredEvent } from '../store';

export const REVIVE_TTL_MS = 600_000;
/** The recruit must survive this many steps: 15 s at 60 steps a second. */
export const RECRUIT_STEPS = 900;

export type ReviveState = 'open' | 'claimed' | 'ready' | 'used' | 'expired';

export interface Revive {
  reviveId: string;
  epoch: number;
  runId: string;
  /** The player who fell. */
  playerId: string;
  nick: string;
  atStep: number;
  height: number;
  openedTs: number;
  /** Stored state. Expiry by time is not stored: see stateAt. */
  state: ReviveState;
  recruitId: string | null;
  recruitNick: string | null;
  /** Event id of revive_ready; orders the recruiters table. */
  readySeq: number | null;
}

export interface HallState {
  revives: Map<string, Revive>;
  /** runId -> reviveId. One revive per run (revive_limit). */
  reviveByRun: Map<string, string>;
  /** epoch -> identities that answered a call in that event, also one that later expired. */
  recruits: Map<number, Set<string>>;
  /** epoch -> identities with at least one accepted run of that event. */
  playersWithRun: Map<number, Set<string>>;
  /** runId -> the first booth entry of that run. */
  banked: Map<string, { bankId: string; ts: number; seq: number }>;
}

export function createHallState(): HallState {
  return { revives: new Map(), reviveByRun: new Map(), recruits: new Map(), playersWithRun: new Map(), banked: new Map() };
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' ? (v as Json) : {});

function addTo(map: Map<number, Set<string>>, epoch: number, playerId: string): void {
  let set = map.get(epoch);
  if (!set) map.set(epoch, (set = new Set()));
  set.add(playerId);
}
const isIn = (map: Map<number, Set<string>>, epoch: number, playerId: string): boolean => map.get(epoch)?.has(playerId) ?? false;

/** Applies one stored event. Unknown types are not the hall's and are skipped here. */
export function applyHallEvent(h: HallState, e: StoredEvent): void {
  const body = obj(e.body);
  const out = obj(e.outcome?.body);
  switch (e.type) {
    case 'revive_opened': {
      const reviveId = String(body.reviveId);
      h.revives.set(reviveId, {
        reviveId,
        epoch: e.epoch,
        runId: String(body.runId),
        playerId: String(body.playerId),
        nick: String(body.nick),
        atStep: Number(body.atStep),
        height: Number(body.height),
        openedTs: e.ts,
        state: 'open',
        recruitId: null,
        recruitNick: null,
        readySeq: null,
      });
      h.reviveByRun.set(String(body.runId), reviveId);
      break;
    }
    case 'revive_claimed': {
      // The reviveId is in the path, not in the request body; the outcome has it.
      const r = h.revives.get(String(out.reviveId));
      if (!r) throw new Error(`revive_claimed for an unknown revive: ${String(out.reviveId)}`);
      r.state = 'claimed';
      r.recruitId = String(body.playerId);
      r.recruitNick = String(body.nick);
      addTo(h.recruits, r.epoch, r.recruitId);
      break;
    }
    case 'revive_ready': {
      const r = h.revives.get(String(out.reviveId));
      if (!r) throw new Error(`revive_ready for an unknown revive: ${String(out.reviveId)}`);
      r.state = 'ready';
      r.readySeq = e.id;
      break;
    }
    case 'run_accepted': {
      // The epoch column of the event is the event the run belongs to.
      addTo(h.playersWithRun, e.epoch, String(body.playerId));
      const permit = obj(body.permit);
      if (out.permitUsed === true && permit.kind === 'revive') {
        const r = h.revives.get(String(permit.id));
        if (!r) throw new Error(`run_accepted used an unknown revive: ${String(permit.id)}`);
        r.state = 'used';
      }
      break;
    }
    case 'banked': {
      const runId = String(out.runId);
      // The first entry of a run stands; a later one with a new bankId changes nothing.
      if (!h.banked.has(runId)) h.banked.set(runId, { bankId: String(out.bankId), ts: e.ts, seq: e.id });
      break;
    }
    case 'event_reset': {
      // Calls still on their way end with the event; a permit that reached
      // ready stays valid for its run, which belongs to the old event too.
      for (const r of h.revives.values()) if (r.state === 'open' || r.state === 'claimed') r.state = 'expired';
      break;
    }
    default:
      break;
  }
}

/** The state a revive has at the given moment: open and claimed run out by time. */
export function stateAt(r: Revive, now: number): ReviveState {
  if ((r.state === 'open' || r.state === 'claimed') && now >= r.openedTs + REVIVE_TTL_MS) return 'expired';
  return r.state;
}

export interface Ctx {
  /** One reading of the clock for the whole request. */
  now: number;
  /** The current event. */
  epoch: number;
}

export type Refusal = { ok: false; status: number; error: string; extra?: Json };
export type Accepted<B> = { ok: true; body: B };
const refuse = (status: number, error: string, extra?: Json): Refusal => ({ ok: false, status, error, ...(extra ? { extra } : {}) });

export interface OpenRequest {
  reviveId: string;
  playerId: string;
  nick: string;
  runId: string;
  round: { epoch: number };
  atStep: number;
  height: number;
}
export interface OpenResponse { reviveId: string; state: 'open'; joinUrl: string; expiresInSec: number }

/** POST /api/revive. The route has already checked the signature of req.round. */
export function decideOpen(
  h: HallState, ctx: Ctx, req: OpenRequest, facts: { reviveEnabled: boolean; publicUrl: string },
): Accepted<OpenResponse> | Refusal {
  if (req.round.epoch !== ctx.epoch) return refuse(422, 'old_event');
  if (!facts.reviveEnabled) return refuse(422, 'revive_disabled');
  if (h.reviveByRun.has(req.runId)) return refuse(422, 'revive_limit');
  return {
    ok: true,
    body: { reviveId: req.reviveId, state: 'open', joinUrl: `${facts.publicUrl}/?r=${req.reviveId}`, expiresInSec: REVIVE_TTL_MS / 1000 },
  };
}

export interface ClaimRequest { playerId: string; nick: string }
export interface ClaimResponse { reviveId: string; state: 'claimed'; forNick: string }

/**
 * POST /api/revive/{reviveId}/claim. A recruit is an identity with no accepted
 * run and no earlier call answered IN THE CURRENT EVENT: after an event reset
 * every phone is new again. Relayed by the task's owner on 2026-12-06 05:00
 * ("po dogadjaju", plan decision 10). The contract (v3, section 6) still says
 * "never"; that sentence is the contract owner's to change.
 * The contract lists the errors without an order; this order is ours.
 */
export function decideClaim(h: HallState, ctx: Ctx, reviveId: string, req: ClaimRequest): Accepted<ClaimResponse> | Refusal {
  const r = h.revives.get(reviveId);
  if (!r) return refuse(404, 'not_found');
  if (r.epoch !== ctx.epoch) return refuse(422, 'old_event');
  if (req.playerId === r.playerId) return refuse(422, 'self_revive');
  const state = stateAt(r, ctx.now);
  if (state === 'expired') return refuse(422, 'revive_expired');
  if (state !== 'open') return refuse(422, 'revive_taken');
  if (isIn(h.playersWithRun, ctx.epoch, req.playerId) || isIn(h.recruits, ctx.epoch, req.playerId)) return refuse(422, 'not_new');
  return { ok: true, body: { reviveId, state: 'claimed', forNick: r.nick } };
}

export interface ReadyRequest { playerId: string; round: { epoch: number; simVersion: number } }
export interface ReadyResponse { reviveId: string; state: 'ready' }

/**
 * POST /api/revive/{reviveId}/ready, the checks before the replay. The route
 * has checked the signature of req.round. When this returns null the route
 * replays the recruit's 900 steps and calls decideReady with the result.
 */
export function refuseReady(h: HallState, ctx: Ctx, reviveId: string, req: ReadyRequest, simVersion: number): Refusal | null {
  const r = h.revives.get(reviveId);
  if (!r) return refuse(404, 'not_found');
  if (r.epoch !== ctx.epoch || req.round.epoch !== ctx.epoch) return refuse(422, 'old_event');
  const state = stateAt(r, ctx.now);
  if (state === 'expired') return refuse(422, 'revive_expired');
  if (state !== 'claimed') return refuse(422, 'not_claimed');
  if (req.playerId !== r.recruitId) return refuse(422, 'not_your_revive');
  if (req.round.simVersion !== simVersion) return refuse(409, 'version_mismatch');
  return null;
}

export function decideReady(
  h: HallState, ctx: Ctx, reviveId: string, req: ReadyRequest, facts: { simVersion: number; aliveAfterReplay: boolean },
): Accepted<ReadyResponse> | Refusal {
  const refused = refuseReady(h, ctx, reviveId, req, facts.simVersion);
  if (refused) return refused;
  // The recruit may try again with a new round.
  if (!facts.aliveAfterReplay) return refuse(422, 'not_alive');
  return { ok: true, body: { reviveId, state: 'ready' } };
}

/**
 * Is the CONTINUE in this run covered by a revive permit (I9)? Valid when the
 * revive is ready, was opened for this run and for this fall step. A permit
 * that reached ready does not run out. It is spent in the run_accepted event,
 * so a second run with the same permit finds it used.
 */
export function revivePermitValid(h: HallState, run: { runId: string; permitId: string; continueStep: number }): boolean {
  const r = h.revives.get(run.permitId);
  return r !== undefined && r.state === 'ready' && r.runId === run.runId && r.atStep === run.continueStep;
}

export interface StatusResponse { reviveId: string; state: ReviveState; byNick: string | null; expiresInSec: number | null }

/** GET /api/revive/{reviveId}; null means 404. */
export function reviveStatus(h: HallState, reviveId: string, now: number): StatusResponse | null {
  const r = h.revives.get(reviveId);
  if (!r) return null;
  const state = stateAt(r, now);
  const expiresInSec = state === 'ready' || state === 'used' ? null
    : state === 'expired' ? 0
    : Math.max(0, Math.ceil((r.openedTs + REVIVE_TTL_MS - now) / 1000));
  return { reviveId, state, byNick: r.recruitNick, expiresInSec };
}

export interface RecruiterRow { rank: number; playerId: string; count: number }

/**
 * The recruiters table (section 7): revives of the event that reached ready,
 * counted by the player who fell; at most five. With the same count, the one
 * who reached it earlier is first. The caller maps playerId to the current
 * nick and passes the hidden players.
 */
export function recruiters(h: HallState, epoch: number, hidden: ReadonlySet<string> = new Set()): RecruiterRow[] {
  const byPlayer = new Map<string, { count: number; reachedAt: number }>();
  const ready = [...h.revives.values()]
    .filter((r) => r.epoch === epoch && r.readySeq !== null && !hidden.has(r.playerId))
    .sort((a, b) => a.readySeq! - b.readySeq!);
  for (const r of ready) {
    const row = byPlayer.get(r.playerId) ?? { count: 0, reachedAt: 0 };
    row.count += 1;
    row.reachedAt = r.readySeq!;
    byPlayer.set(r.playerId, row);
  }
  return [...byPlayer.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].reachedAt - b[1].reachedAt)
    .slice(0, 5)
    .map(([playerId, row], i) => ({ rank: i + 1, playerId, count: row.count }));
}
