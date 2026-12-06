// Pages, built assets and content packs, read into memory once at start.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export interface StaticFile { body: Buffer; type: string; cache: string }

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
const typeOf = (name: string) => TYPES[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream';

// Contract v2, change 2: pages are revalidated every time, hashed assets never.
export const CACHE_PAGE = 'no-cache';
export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';

const PAGES: Record<string, string> = {
  'client/index.html': '/',
  'client/check.html': '/check',
  'tablet/index.html': '/tablet/',
  'operator/index.html': '/operator/',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** URL path -> file, from the Vite output folder. Missing folder -> no pages. */
export function loadStatic(dir: string): Map<string, StaticFile> {
  const out = new Map<string, StaticFile>();
  if (!existsSync(dir)) return out;
  for (const full of walk(dir)) {
    const rel = relative(dir, full).split(sep).join('/');
    const page = PAGES[rel];
    if (page) out.set(page, { body: readFileSync(full), type: typeOf(rel), cache: CACHE_PAGE });
    else if (rel.startsWith('assets/')) out.set(`/${rel}`, { body: readFileSync(full), type: typeOf(rel), cache: CACHE_IMMUTABLE });
  }
  return out;
}

/** First 8 hex characters of SHA-256 (ugovor, section 3). */
export function shortHash(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 8);
}

export interface LoadedPack { packId: string; title: string; hash: string; bytes: Buffer; json: unknown; url: string }

/** content/{packId}.json -> served at /content/{packId}.{packHash}.json. */
export function loadPacks(dir: string): Map<string, LoadedPack> {
  const out = new Map<string, LoadedPack>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const m = /^([a-z0-9-]+)\.json$/.exec(name);
    if (!m) continue;
    const bytes = readFileSync(join(dir, name));
    const json = JSON.parse(bytes.toString('utf8')) as { title?: string };
    const hash = shortHash(bytes);
    out.set(m[1]!, { packId: m[1]!, title: json.title ?? m[1]!, hash, bytes, json, url: `/content/${m[1]}.${hash}.json` });
  }
  return out;
}
