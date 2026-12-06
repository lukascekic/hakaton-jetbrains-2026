// What the player reads about a run (ugovor, section 4, "Šta igrač vidi").
import type { RunState } from '../net';

const WHY: Record<string, string> = {
  needs_bank: 'Unesi kod sa štanda',
  late: 'Tabela za taj sat je zatvorena',
  old_event: 'Ovaj događaj je završen',
  old_version: 'Igra je ažurirana, pa ova runda nije na tabeli',
  permit_invalid: 'Nastavak nije važio, pa ova runda nije na tabeli',
};

/** Refusals of POST /api/run, by error code (ugovor, sections 1 and 4). */
const REJECTED: Record<string, string> = {
  invalid: 'Runda nije ispravna, pa nije upisana',
  id_conflict: 'Runda je već poslata u drugom obliku',
  too_large: 'Runda je predugačka, pa nije upisana',
  bad_signature: 'Opis runde nije važeći, pa runda nije upisana',
  impossible: 'Ta visina nije moguća, pa runda nije upisana',
  rate_limited: 'Prečesto. Sačekaj malo pa igraj ponovo',
  not_found: 'Server ne zna za ovu rundu',
};

/** Lines to show for one run state; the first is the main one. */
export function runStateLines(s: RunState): string[] {
  switch (s.kind) {
    case 'saved':
      return ['Sačuvano na telefonu, šalje se'];
    case 'memory':
      return ['Ne zatvaraj stranicu dok se rezultat ne pošalje'];
    case 'accepted': {
      const lines = [`Upisano: ${s.response.height}`];
      const why = s.response.why;
      if (why !== null) lines.push(WHY[why] ?? why);
      return lines;
    }
    case 'rejected':
      return [REJECTED[s.error] ?? `Runda nije upisana (${s.error})`];
  }
}

/** Contract, section 4: after "old_version" the page loads again. */
export function reloadsAfter(s: RunState): boolean {
  return s.kind === 'accepted' && s.response.why === 'old_version';
}
