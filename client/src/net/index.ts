// The phone's link to the server. Owner: task 06; in task 04, order 04-2.
//
// THE SIGNATURES BELOW ARE FROZEN (task 04, phase 0). client/src/game and
// client/src/ui (order 04-1) call only these. Whoever must change one tells
// the lead of task 04 first.
//
// Phase 0 body: works without a server. loadRound falls back to a local round
// and submitRun pretends the server accepted the run, so order 04-1 can build
// the whole loop before order 04-2 is done. Order 04-2 replaces the bodies:
// identity under navigator.locks, GET /api/round with the cached copy as
// fallback, runs kept in localStorage under game.cmd.run:{runId} and resent by
// the phone rule (ugovor, sections 1 and 11), and only responses that carry
// X-Contract-Version count as the server's.
import type { Pack, RoundConfig, RoundDescriptor, RunResponse } from '@hakaton/contract';
import { configFor, SIM_VERSION, type Input } from '@hakaton/sim';

export interface Identity {
  playerId: string;
  nick: string;
  /** false: the phone cannot keep data; the UI shows "Ne zatvaraj stranicu dok se rezultat ne pošalje". */
  storageOk: boolean;
}

export interface RoundInfo {
  round: RoundDescriptor;
  config: RoundConfig;
  pack: Pack;
  hourClosesInSec: number;
  /** true when the server could not be reached and the last saved round is used. */
  fromCache: boolean;
}

export interface FinishedRun {
  round: RoundDescriptor;
  steps: number;
  inputs: readonly Input[];
  claim: { height: number; hash: string };
}

/** What the player sees about one run (ugovor, section 4, "Šta igrač vidi"). */
export type RunState =
  | { kind: 'saved'; runId: string } // "Sačuvano na telefonu, šalje se"
  | { kind: 'memory'; runId: string } // "Ne zatvaraj stranicu dok se rezultat ne pošalje"
  | { kind: 'accepted'; runId: string; response: RunResponse } // "Upisano: {height}", plus the text for `why`
  | { kind: 'rejected'; runId: string; error: string }; // text by error code

/** Identity of this browser profile. Never throws, also without storage. */
export async function initNet(): Promise<Identity> {
  const playerId = crypto.randomUUID();
  return { playerId, nick: `Kodee-${String(Math.floor(Math.random() * 9000) + 1000)}`, storageOk: false };
}

/** The round to play next. Throws only when there is neither a server nor a saved round. */
export async function loadRound(): Promise<RoundInfo> {
  return {
    round: {
      epoch: 1, hour: 0, variant: 0, seed: 1830492211, simVersion: SIM_VERSION,
      packId: 'kotlin', packHash: '00000000', configHash: '00000000', sig: '0'.repeat(64),
    },
    config: { difficulty: 2, reviveEnabled: false, bankRequired: false, bankSymbols: 10, sim: { ...configFor(2) } },
    pack: {
      formatVersion: 1, packId: 'kotlin', title: 'Kotlin', lang: 'sr',
      pairs: [{ id: 'null-safe-call', enemy: { icon: 'ghost', label: 'null' }, right: { chip: '?.' }, traps: [{ chip: '!!', why: 'NPE' }], fixed: 'user?.name', ask: '?' }],
    },
    hourClosesInSec: 3600,
    fromCache: true,
  };
}

const listeners = new Set<(s: RunState) => void>();

/** Keeps the run and starts sending it. Returns the first state at once; later states go to onRunState. */
export function submitRun(run: FinishedRun): RunState {
  const runId = crypto.randomUUID();
  setTimeout(() => {
    const response: RunResponse = {
      runId, status: 'accepted', height: run.claim.height, verify: 'none', mismatch: false,
      permitUsed: false, epoch: run.round.epoch, hour: run.round.hour, onTable: false, why: 'old_version',
    };
    for (const l of listeners) l({ kind: 'accepted', runId, response });
  }, 300);
  return { kind: 'memory', runId };
}

/** Subscribes to state changes of every run this page sends. Returns an unsubscribe function. */
export function onRunState(listener: (s: RunState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
