import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encode, modulesPath, QUIET } from '../src/qr';

// SHA-256 of qrcodegen.ts as downloaded from github.com/nayuki/QR-Code-generator
// (typescript-javascript/qrcodegen.ts, master, 2026-12-06), before `export` was added.
const UPSTREAM_SHA256 = '239c01a99206650266402e8fe5dd34739e7d4e7190df215412fa0d3e2365afa2';

describe('QR', () => {
  it('the vendored library is upstream with only `export` added to its three namespaces', () => {
    const ours = readFileSync(new URL('../src/vendor/qrcodegen.ts', import.meta.url), 'utf8');
    const upstream = ours.replace(/^export namespace /gm, 'namespace ');
    expect(ours.match(/^export namespace /gm)).toHaveLength(3);
    expect(createHash('sha256').update(upstream).digest('hex')).toBe(UPSTREAM_SHA256);
  });

  it('the size is 17 + 4 x version, with finder patterns in three corners', () => {
    const m = encode('https://hakaton.autoservisx.rs/');
    expect((m.size - 17) % 4).toBe(0);
    const finder = (x0: number, y0: number) => {
      for (let i = 0; i < 7; i++) {
        expect(m.dark(x0 + i, y0)).toBe(true);
        expect(m.dark(x0, y0 + i)).toBe(true);
        expect(m.dark(x0 + i, y0 + 6)).toBe(true);
      }
      expect(m.dark(x0 + 1, y0 + 1)).toBe(false);
      expect(m.dark(x0 + 3, y0 + 3)).toBe(true);
    };
    finder(0, 0);
    finder(m.size - 7, 0);
    finder(0, m.size - 7);
  });

  it('every module is offset by a quiet zone of 4', () => {
    const m = encode('https://hakaton.autoservisx.rs/');
    const coords = [...modulesPath(m).matchAll(/M(\d+) (\d+)/g)].map((x) => [Number(x[1]), Number(x[2])]);
    expect(Math.min(...coords.map((c) => c[0]))).toBe(QUIET);
    expect(Math.max(...coords.map((c) => c[1]))).toBe(QUIET + m.size - 1);
  });
});
