// The pair the end-of-round screen talks about (dizajn, section 4, tel-kraj):
// the one that hurt the most in this run. Pure: the sim's gate log and the
// pack's texts in, what to print out.
import type { Pack } from '@hakaton/contract';
import type { GateLogEntry } from '@hakaton/sim';

export interface Lesson {
  pairIndex: number;
  enemy: { icon: string; label: string };
  /** The trap the player flew through, with the pack's reason; null when no gate was missed. */
  picked: { chip: string; why: string } | null;
  /** The chip of the right fix. */
  right: string;
  /** The fixed line of code. */
  fixed: string;
  /** The question for the person at the booth. */
  ask: string;
  /** Wrong gates in the whole run: the count on the Problems bar. */
  misses: number;
}

/** A chip is a word, an icon, or both; in a sentence the word comes first. */
function chipText(c: { chip?: string; icon?: string }): string {
  return c.chip ?? c.icon ?? '';
}

/** Index of the largest count; on a tie, the key seen last. */
function mostOften(keys: readonly number[]): number {
  const count = new Map<number, number>();
  for (const k of keys) count.set(k, (count.get(k) ?? 0) + 1);
  let best = keys[0]!;
  for (const k of keys) if (count.get(k)! >= count.get(best)!) best = k;
  return best;
}

/**
 * The pair missed most often (on a tie, missed last), with the trap picked
 * most often in it. Without a wrong gate: the pair that left the least time
 * between its announcement and its gate. Null when no gate was passed.
 */
export function pickLesson(gateLog: readonly GateLogEntry[], pack: Pack): Lesson | null {
  // A row the pack cannot name is not shown: a wrong text is worse than none.
  // A practice row (pairIndex < 0, sim TUTORIAL_ROWS) is never the lesson.
  const known = gateLog.filter((g) => {
    if (g.pairIndex < 0) return false;
    const pair = pack.pairs[g.pairIndex];
    return pair !== undefined && (g.right ? g.choice === 0 : pair.traps[g.choice - 1] !== undefined);
  });
  if (known.length === 0) return null;

  const wrong = known.filter((g) => !g.right);
  if (wrong.length > 0) {
    const pairIndex = mostOften(wrong.map((g) => g.pairIndex));
    const pair = pack.pairs[pairIndex]!;
    const trap = pair.traps[mostOften(wrong.filter((g) => g.pairIndex === pairIndex).map((g) => g.choice)) - 1]!;
    return {
      pairIndex, enemy: { icon: pair.enemy.icon, label: pair.enemy.label },
      picked: { chip: chipText(trap), why: trap.why },
      right: chipText(pair.right), fixed: pair.fixed, ask: pair.ask, misses: wrong.length,
    };
  }

  let tight = known[0]!;
  for (const g of known) if (g.triggerStep - g.announceStep <= tight.triggerStep - tight.announceStep) tight = g;
  const pair = pack.pairs[tight.pairIndex]!;
  return {
    pairIndex: tight.pairIndex, enemy: { icon: pair.enemy.icon, label: pair.enemy.label },
    picked: null, right: chipText(pair.right), fixed: pair.fixed, ask: pair.ask, misses: 0,
  };
}
