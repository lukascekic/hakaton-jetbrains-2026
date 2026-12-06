import type { RunResponse } from '@hakaton/contract';
import { describe, expect, it } from 'vitest';
import { reloadsAfter, runStateLines } from '../src/ui/texts';

const runId = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const response = (why: RunResponse['why']): RunResponse => ({
  runId, status: 'accepted', height: 842, verify: 'replay', mismatch: false,
  permitUsed: false, epoch: 1, hour: 495922, onTable: why === null, why,
});

describe('what the player reads (ugovor, section 4)', () => {
  it('saved and memory', () => {
    expect(runStateLines({ kind: 'saved', runId })).toEqual(['Sačuvano na telefonu, šalje se']);
    expect(runStateLines({ kind: 'memory', runId })).toEqual(['Ne zatvaraj stranicu dok se rezultat ne pošalje']);
  });

  it('accepted carries the height from the response, and the text for why', () => {
    expect(runStateLines({ kind: 'accepted', runId, response: response(null) })).toEqual(['Upisano: 842']);
    expect(runStateLines({ kind: 'accepted', runId, response: response('needs_bank') })).toEqual(['Upisano: 842', 'Unesi kod sa štanda']);
    expect(runStateLines({ kind: 'accepted', runId, response: response('late') })[1]).toBe('Tabela za taj sat je zatvorena');
    expect(runStateLines({ kind: 'accepted', runId, response: response('old_event') })[1]).toBe('Ovaj događaj je završen');
    expect(runStateLines({ kind: 'accepted', runId, response: response('old_version') })[1]).toBe('Igra je ažurirana, pa ova runda nije na tabeli');
    expect(runStateLines({ kind: 'accepted', runId, response: response('permit_invalid') })[1]).toBe('Nastavak nije važio, pa ova runda nije na tabeli');
  });

  it('only old_version reloads the page', () => {
    expect(reloadsAfter({ kind: 'accepted', runId, response: response('old_version') })).toBe(true);
    expect(reloadsAfter({ kind: 'accepted', runId, response: response('needs_bank') })).toBe(false);
    expect(reloadsAfter({ kind: 'memory', runId })).toBe(false);
  });

  it('a refusal shows a text by its code, also for an unknown code', () => {
    expect(runStateLines({ kind: 'rejected', runId, error: 'impossible' })[0]).toMatch(/nije moguća/);
    expect(runStateLines({ kind: 'rejected', runId, error: 'something_new' })[0]).toContain('something_new');
  });
});
