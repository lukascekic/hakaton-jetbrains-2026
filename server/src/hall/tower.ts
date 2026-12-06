// Positions for the tower on the iPad page (ugovor, section 5). Memory only,
// on purpose: a position is never stored and never repeated, and the tower
// fills itself again within two seconds after a restart (docs/arhitektura.md,
// section 3, "Položaji za kulu: ne, namerno").
export const POSITION_TTL_MS = 6000;
export const POSITION_EVERY_MS = 1000;
export const TOWER_MAX = 50;

interface Position { nick: string; hour: number; height: number; ts: number }

export class Tower {
  private readonly byPlayer = new Map<string, Position>();
  /** Grows with every change of the tower: a new position or one that ran out. Feeds `v` of GET /api/tablet. */
  changes = 0;

  /** false when this player sent a position less than a second ago (429). */
  report(playerId: string, p: { nick: string; hour: number; height: number }, now: number): { ok: true } | { ok: false; retryAfterSec: number } {
    const last = this.byPlayer.get(playerId);
    if (last && now - last.ts < POSITION_EVERY_MS) return { ok: false, retryAfterSec: 1 };
    this.byPlayer.set(playerId, { ...p, ts: now });
    this.changes += 1;
    // Without an open iPad page nothing else prunes; keep the map bounded.
    if (this.byPlayer.size > 2000) this.prune(now);
    return { ok: true };
  }

  /** Players whose position arrived in the last 6 s, highest first, at most 50. */
  current(now: number, hidden: ReadonlySet<string>): { nick: string; height: number }[] {
    this.prune(now);
    return [...this.byPlayer.entries()]
      .filter(([playerId]) => !hidden.has(playerId))
      .sort((a, b) => b[1].height - a[1].height || a[1].ts - b[1].ts)
      .slice(0, TOWER_MAX)
      .map(([, p]) => ({ nick: p.nick, height: p.height }));
  }

  /** Whether this player sent a position in the last 6 s. */
  has(playerId: string): boolean {
    return this.byPlayer.has(playerId);
  }

  /** How many players sent a position in the last 6 s. */
  playingNow(now: number): number {
    this.prune(now);
    return this.byPlayer.size;
  }

  /** Drops positions older than 6 s; each one dropped is a change of the tower. */
  private prune(now: number): void {
    for (const [playerId, p] of this.byPlayer) {
      if (now - p.ts >= POSITION_TTL_MS) {
        this.byPlayer.delete(playerId);
        this.changes += 1;
      }
    }
  }
}
