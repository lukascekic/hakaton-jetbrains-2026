import type { RunResponse } from '@hakaton/contract';
import { describe, expect, it } from 'vitest';
import { bankedLines, MESSAGES, missionLine, reloadsAfter, runStateLines } from '../src/ui/texts';

const runId = '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f';
const response = (why: RunResponse['why']): RunResponse => ({
  runId, status: 'accepted', height: 842, verify: 'replay', mismatch: false,
  permitUsed: false, epoch: 1, hour: 495922, onTable: why === null, why,
});

// The UI is in English: docs/dizajn.md, section 4, has the table of these texts.
describe('what the player reads (dizajn, section 4; ugovor, section 4)', () => {
  it('saved and memory', () => {
    expect(runStateLines({ kind: 'saved', runId })).toEqual(['Saved on this phone, sending']);
    expect(runStateLines({ kind: 'memory', runId })).toEqual(['Keep this page open until your score is sent']);
  });

  it('accepted carries the height from the response, and the text for why', () => {
    expect(runStateLines({ kind: 'accepted', runId, response: response(null) })).toEqual(['Saved: 842']);
    expect(runStateLines({ kind: 'accepted', runId, response: response('needs_bank') })).toEqual(['Saved: 842', "Enter the booth code to get on this hour's table"]);
    expect(runStateLines({ kind: 'accepted', runId, response: response('late') })[1]).toBe("This hour's table is closed");
    expect(runStateLines({ kind: 'accepted', runId, response: response('old_event') })[1]).toBe('This event has ended');
    expect(runStateLines({ kind: 'accepted', runId, response: response('old_version') })[1]).toBe('The game was updated, so this round is not on the table');
    expect(runStateLines({ kind: 'accepted', runId, response: response('permit_invalid') })[1]).toBe('The continue was not valid, so this round is not on the table');
  });

  it('only old_version reloads the page', () => {
    expect(reloadsAfter({ kind: 'accepted', runId, response: response('old_version') })).toBe(true);
    expect(reloadsAfter({ kind: 'accepted', runId, response: response('needs_bank') })).toBe(false);
    expect(reloadsAfter({ kind: 'memory', runId })).toBe(false);
  });

  it('a refusal shows a text by its code, also for an unknown code', () => {
    expect(runStateLines({ kind: 'rejected', runId, error: 'impossible' })[0]).toMatch(/not possible/);
    expect(runStateLines({ kind: 'rejected', runId, error: 'something_new' })[0]).toContain('something_new');
  });

  it('after the booth code: on the table, or entered without a place', () => {
    expect(bankedLines(842, true)).toEqual(['Saved: 842', "You are on this hour's table"]);
    expect(bankedLines(842, false)[0]).toBe('Saved: 842');
    expect(bankedLines(842, false)[1]).toMatch(/not on the table/);
  });

  it("the recruit's note names the player who waits", () => {
    expect(missionLine('ready', 'ana')).toBe('Done: ana is back in the game');
    expect(missionLine('not_alive', 'ana')).toMatch(/ana was not revived/);
    expect(missionLine('failed', 'ana')).toMatch(/ana was not revived/);
  });

  it('no text is left in Serbian', () => {
    const all = [
      ...runStateLines({ kind: 'saved', runId }), ...runStateLines({ kind: 'memory', runId }),
      ...(['needs_bank', 'late', 'old_event', 'old_version', 'permit_invalid'] as const).flatMap((w) => runStateLines({ kind: 'accepted', runId, response: response(w) })),
      ...['invalid', 'id_conflict', 'too_large', 'bad_signature', 'impossible', 'rate_limited', 'not_found', 'x'].flatMap((e) => runStateLines({ kind: 'rejected', runId, error: e })),
      ...bankedLines(1, true), ...bankedLines(1, false),
      ...(['ready', 'not_alive', 'failed'] as const).map((o) => missionLine(o, 'ana')),
      ...Object.values(MESSAGES),
    ];
    for (const text of all) expect(text).toMatch(/^[\x20-\x7e]+$/);
    expect(all.join(' ')).not.toMatch(/\b(runda|upisan|tabela|igra|nije|kod sa)\b/i);
  });
});
