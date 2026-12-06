import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { canonicalJson, inputsInOrder, NICK_RE, Pack, RunRequest } from '../src/index';
import kotlin from '../../content/kotlin.json';

describe('canonicalJson', () => {
  it('sorts keys at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: 0 } }))
      .toBe('{"a":{"c":0,"d":[1,{"x":1,"y":2}]},"b":1}');
  });
  it('gives the same text for the same body sent with another key order', () => {
    expect(canonicalJson({ runId: 'r', steps: 3, claim: { hash: 'h', height: 1 } }))
      .toBe(canonicalJson({ claim: { height: 1, hash: 'h' }, steps: 3, runId: 'r' }));
  });
});

describe('inputsInOrder', () => {
  it('accepts ordered inputs inside the run', () => {
    expect(inputsInOrder([[0, 1, 5], [0, 1, 6], [9, 1, 7]], 10)).toBe(true);
  });
  it('rejects a step out of order or at steps', () => {
    expect(inputsInOrder([[5, 1, 1], [4, 1, 1]], 10)).toBe(false);
    expect(inputsInOrder([[10, 1, 1]], 10)).toBe(false);
  });
});

describe('schemas', () => {
  it('the pack in content/ is a valid pack', () => {
    expect(Value.Check(Pack, kotlin)).toBe(true);
  });
  it('the run example from the contract is valid', () => {
    const run = {
      runId: '5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f',
      playerId: 'a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10',
      nick: 'Kodee-4821',
      round: { epoch: 1, hour: 495922, variant: 0, seed: 1830492211, simVersion: 1, packId: 'kotlin', packHash: '3f9a1c2e', configHash: 'b71d04aa', sig: '0'.repeat(64) },
      steps: 4980,
      inputs: [[0, 1, 512], [37, 1, 640]],
      claim: { height: 842, hash: '5d41402a' },
    };
    expect(Value.Check(RunRequest, run)).toBe(true);
    expect(Value.Check(RunRequest, { ...run, extra: 1 })).toBe(false);
  });
  it('nick rule', () => {
    expect(NICK_RE.test('Kodee-4821')).toBe(true);
    expect(NICK_RE.test('Đorđe_1')).toBe(true);
    expect(NICK_RE.test('<b>x</b>')).toBe(false);
    expect(NICK_RE.test('')).toBe(false);
    expect(NICK_RE.test('x'.repeat(17))).toBe(false);
  });
});
