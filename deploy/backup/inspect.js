'use strict';
// Reads one data copy and says what is in it. Used for the restore test: the
// copy is mounted read-only into a throwaway container with no network, and
// this script must be able to read every file in it.
const fs = require('node:fs');
const path = require('node:path');

const DIR = process.env.DATA_DIR || '/data';
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');
let failed = false;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const files = walk(DIR);
if (files.length === 0) {
  console.log('EMPTY: the copy has no files');
  failed = true;
}
for (const file of files) {
  const name = path.relative(DIR, file);
  try {
    const bytes = fs.readFileSync(file);
    if (bytes.subarray(0, 16).equals(SQLITE_MAGIC)) {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      const verdict = Object.values(db.prepare('PRAGMA integrity_check').get())[0];
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
      const counts = tables.map((t) => `${t}=${db.prepare(`SELECT count(*) AS c FROM "${t}"`).get().c}`);
      db.close();
      console.log(`${name}: sqlite, integrity ${verdict}, rows ${counts.join(', ') || 'none'}`);
      if (verdict !== 'ok') failed = true;
    } else if (name.endsWith('.json')) {
      JSON.parse(bytes.toString('utf8'));
      console.log(`${name}: json, ${bytes.length} bytes: ${bytes.toString('utf8').slice(0, 120)}`);
    } else {
      console.log(`${name}: ${bytes.length} bytes`);
    }
  } catch (err) {
    console.log(`${name}: UNREADABLE (${err.message})`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
