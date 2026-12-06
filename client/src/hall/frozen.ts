// A run that waits for a revive, kept on the phone (docs/ugovor.md, sections
// 6 and 11). One key for one run, game.frozen.{runId}; written once when the
// player asks for a revive and removed once. The record carries everything
// sim.restore needs, so it does not depend on game.round, which another tab
// may have replaced with a newer pack or difficulty in the meantime.
import type { RoundConfig, RoundDescriptor } from '@hakaton/contract';
import type { Input } from '@hakaton/sim';

export const FROZEN_PREFIX = 'game.frozen.';
/** Records older than this are dropped on reading; a revive call lives ten minutes. */
export const FROZEN_MAX_AGE_MS = 24 * 3_600_000;

export interface FrozenRun {
  v: 1;
  runId: string;
  reviveId: string;
  round: RoundDescriptor;
  /** The whole config of this round, not only its hash. */
  config: RoundConfig;
  inputs: Input[];
  fellAtStep: number;
  height: number;
  /** This phone's clock when the record was written. Only orders records and drops old ones. */
  savedAt: number;
}

/** The part of Storage this file uses; tests pass their own. */
export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

function looksFrozen(v: unknown): v is FrozenRun {
  if (v === null || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return r.v === 1 && typeof r.runId === 'string' && typeof r.reviveId === 'string'
    && r.round !== null && typeof r.round === 'object' && r.config !== null && typeof r.config === 'object'
    && Array.isArray(r.inputs) && Number.isInteger(r.fellAtStep) && Number.isInteger(r.height) && typeof r.savedAt === 'number';
}

/** false when the phone cannot keep data; the run then stays frozen only while the page is open. */
export function saveFrozen(store: KeyValue, run: FrozenRun): boolean {
  try {
    store.setItem(FROZEN_PREFIX + run.runId, JSON.stringify(run));
    return true;
  } catch {
    return false;
  }
}

export function removeFrozen(store: KeyValue, runId: string): void {
  try {
    store.removeItem(FROZEN_PREFIX + runId);
  } catch {
    // nothing to remove from a storage that does not work
  }
}

/** Every readable record, newest first. Broken and too old records are removed on the way. */
export function listFrozen(store: KeyValue, now: number): FrozenRun[] {
  const found: FrozenRun[] = [];
  const drop: string[] = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key || !key.startsWith(FROZEN_PREFIX)) continue;
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(store.getItem(key) ?? 'null');
      } catch {
        parsed = null;
      }
      if (looksFrozen(parsed) && key === FROZEN_PREFIX + parsed.runId && now - parsed.savedAt < FROZEN_MAX_AGE_MS) found.push(parsed);
      else drop.push(key);
    }
    // Removing while walking the keys would shift their numbers.
    for (const key of drop) store.removeItem(key);
  } catch {
    return [];
  }
  return found.sort((a, b) => b.savedAt - a.savedAt || (a.runId < b.runId ? -1 : 1));
}

/** The run to offer when the page opens: the newest one. The server says whether its call still stands. */
export function newestFrozen(store: KeyValue, now: number): FrozenRun | null {
  return listFrozen(store, now)[0] ?? null;
}
