// The frozen run on the phone: what comes back after a refresh must be the
// run that fell, with its own config, whatever happened to game.round since.
import { describe, expect, it } from 'vitest';
import { FROZEN_MAX_AGE_MS, FROZEN_PREFIX, listFrozen, newestFrozen, removeFrozen, saveFrozen, type FrozenRun, type KeyValue } from '../src/hall/frozen';

class MemoryStorage implements KeyValue {
  readonly map = new Map<string, string>();
  failWrites = false;
  get length(): number { return this.map.size; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.map.set(k, v);
  }
  removeItem(k: string): void { this.map.delete(k); }
}

const T0 = 1_785_319_200_000;
const frozen = (runId: string, savedAt: number, difficulty: 1 | 2 | 3 = 2): FrozenRun => ({
  v: 1,
  runId,
  reviveId: `revive-of-${runId}`,
  round: { epoch: 1, hour: 495922, variant: 0, seed: 1830492211, simVersion: 1, packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: '0'.repeat(64) },
  config: { difficulty, reviveEnabled: true, bankRequired: false, bankSymbols: 10, sim: { speedStart: 180 } },
  inputs: [[0, 1, 512], [37, 1, 640]],
  fellAtStep: 3120,
  height: 640,
  savedAt,
});

describe('frozen run', () => {
  it('comes back whole after a refresh, under its own key', () => {
    const s = new MemoryStorage();
    expect(saveFrozen(s, frozen('run-a', T0))).toBe(true);
    expect([...s.map.keys()]).toEqual([`${FROZEN_PREFIX}run-a`]);
    expect(newestFrozen(s, T0 + 5000)).toEqual(frozen('run-a', T0));
  });

  it('keeps its own config when another tab has moved on to a new pack and difficulty', () => {
    const s = new MemoryStorage();
    saveFrozen(s, frozen('run-a', T0, 2));
    // The other tab overwrites the shared last-round key; the frozen record does not read it.
    s.setItem('game.round', JSON.stringify({ config: { difficulty: 3 }, round: { packHash: 'ffffffff' } }));
    const back = newestFrozen(s, T0 + 1000)!;
    expect(back.config.difficulty).toBe(2);
    expect(back.round.packHash).toBe('3f9a1c2e');
  });

  it('offers the newest one when there are several, and removes only the one asked', () => {
    const s = new MemoryStorage();
    saveFrozen(s, frozen('run-a', T0));
    saveFrozen(s, frozen('run-b', T0 + 60_000));
    expect(listFrozen(s, T0 + 61_000).map((r) => r.runId)).toEqual(['run-b', 'run-a']);
    removeFrozen(s, 'run-b');
    expect(newestFrozen(s, T0 + 61_000)?.runId).toBe('run-a');
    removeFrozen(s, 'run-a');
    expect(newestFrozen(s, T0 + 61_000)).toBeNull();
  });

  it('drops a broken record, a record under a wrong key and a record that is too old, and leaves other keys alone', () => {
    const s = new MemoryStorage();
    s.setItem(`${FROZEN_PREFIX}broken`, '{not json');
    s.setItem(`${FROZEN_PREFIX}half`, JSON.stringify({ v: 1, runId: 'half' }));
    s.setItem(`${FROZEN_PREFIX}other-key`, JSON.stringify(frozen('run-x', T0)));
    saveFrozen(s, frozen('run-old', T0 - FROZEN_MAX_AGE_MS));
    saveFrozen(s, frozen('run-a', T0));
    s.setItem('game.player', 'someone');
    expect(listFrozen(s, T0).map((r) => r.runId)).toEqual(['run-a']);
    expect([...s.map.keys()].sort()).toEqual([`${FROZEN_PREFIX}run-a`, 'game.player']);
  });

  it('says so when the phone cannot keep data', () => {
    const s = new MemoryStorage();
    s.failWrites = true;
    expect(saveFrozen(s, frozen('run-a', T0))).toBe(false);
    expect(newestFrozen(s, T0)).toBeNull();
  });
});
