'use strict';
// Backup loop for the game data. Runs in its own container with no network,
// next to the game container, and shares only the data volume with it.
//
// Every INTERVAL_SEC it writes one complete copy of DATA_DIR into
// BACKUP_DIR/<UTC time>/ and keeps the newest KEEP copies.
//
// - A SQLite database is copied with VACUUM INTO, the supported way to take a
//   consistent snapshot of a database another process is writing. It is never
//   copied as a plain file. The snapshot is checked before it is accepted.
// - Any other file is copied as it is. The application must replace such files
//   by rename (write a temp file, rename it), so a copy is always whole.
// - A copy is built in a temp folder and renamed at the end. If it fails, for
//   example when the disk is full, the temp folder is removed, the earlier
//   copies stay readable, and the error is written to LAST_ERROR.
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || '/data';
const BACKUP_DIR = process.env.BACKUP_DIR || '/backups';
const INTERVAL_SEC = Number(process.env.INTERVAL_SEC || 300);
const KEEP = Number(process.env.KEEP || 48);
const ONCE = process.argv.includes('--once');
const NAME = /^\d{8}T\d{6}Z$/;
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');
const SKIP = /(-wal|-shm|-journal|\.tmp)$/;

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

function isSqlite(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    return fs.readSync(fd, head, 0, 16, 0) === 16 && head.equals(SQLITE_MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile() && !SKIP.test(entry.name)) out.push(path.relative(base, full));
  }
  return out;
}

function snapshotSqlite(source, target) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    const row = copy.prepare('PRAGMA integrity_check').get();
    const verdict = row && Object.values(row)[0];
    if (verdict !== 'ok') throw new Error(`integrity check of the copy says: ${verdict}`);
  } finally {
    copy.close();
  }
}

function freeBytes(dir) {
  const s = fs.statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

function runOnce() {
  const files = listFiles(DATA_DIR);
  const size = files.reduce((sum, f) => sum + fs.statSync(path.join(DATA_DIR, f)).size, 0);
  // Refuse to start a copy that could fill the disk. The two BACKUP_TEST_*
  // variables exist only for deploy/test/backup-full-disk.sh.
  const margin = Number(process.env.BACKUP_TEST_MARGIN_BYTES ?? 16 * 1024 * 1024);
  if (!process.env.BACKUP_TEST_SKIP_SPACE_CHECK && freeBytes(BACKUP_DIR) < size * 2 + margin) {
    throw new Error('not enough free space for a copy');
  }

  const name = stamp();
  const tmp = path.join(BACKUP_DIR, `tmp-${name}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    for (const rel of files) {
      const source = path.join(DATA_DIR, rel);
      const target = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (isSqlite(source)) snapshotSqlite(source, target);
      else fs.copyFileSync(source, target);
    }
    fs.renameSync(tmp, path.join(BACKUP_DIR, name));
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }

  const copies = fs.readdirSync(BACKUP_DIR).filter((n) => NAME.test(n)).sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - KEEP))) {
    fs.rmSync(path.join(BACKUP_DIR, old), { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(BACKUP_DIR, 'LAST_OK'), `${name} files=${files.length} bytes=${size}\n`);
  fs.rmSync(path.join(BACKUP_DIR, 'LAST_ERROR'), { force: true });
  console.log(`backup ${name}: ${files.length} files, ${size} bytes`);
}

function attempt() {
  try {
    runOnce();
    return true;
  } catch (err) {
    const message = `${new Date().toISOString()} ${err.message}`;
    console.error(`backup failed: ${message}`);
    try {
      fs.writeFileSync(path.join(BACKUP_DIR, 'LAST_ERROR'), `${message}\n`);
    } catch {
      // The disk may be full; the missing LAST_OK update is the signal then.
    }
    return false;
  }
}

if (ONCE) {
  process.exit(attempt() ? 0 : 1);
} else {
  console.log(`backup loop: every ${INTERVAL_SEC} s, keep ${KEEP}, ${DATA_DIR} -> ${BACKUP_DIR}`);
  attempt();
  setInterval(attempt, INTERVAL_SEC * 1000);
  process.on('SIGTERM', () => process.exit(0));
}
