#!/usr/bin/env node
// Copy the newest data backup from the server to this laptop and check that
// it can be read. The laptop is the copy that survives the loss of the server.
//
//   node deploy/pull-backup.mjs
//
// deploy.mjs calls this before every change of version. Run it by hand before
// people start playing, and whenever you want a copy off the server.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STATE_DIR, fail } from './lib.mjs';

const TARGET = path.join(STATE_DIR, 'backups');
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

// Every file must be readable; every SQLite file must pass its own check.
async function checkCopy(dir) {
  const notes = [];
  for (const file of listFiles(dir)) {
    const head = fs.readFileSync(file).subarray(0, 16);
    if (head.equals(SQLITE_MAGIC)) {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const verdict = Object.values(db.prepare('PRAGMA integrity_check').get())[0];
        if (verdict !== 'ok') throw new Error(`${path.basename(file)}: integrity check says ${verdict}`);
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
        const counts = tables.map((t) => `${t}=${db.prepare(`SELECT count(*) AS c FROM "${t}"`).get().c}`);
        notes.push(`${path.basename(file)}: ok, rows ${counts.join(', ') || 'none'}`);
      } finally {
        db.close();
      }
    } else {
      notes.push(`${path.basename(file)}: ${fs.statSync(file).size} bytes`);
    }
  }
  return notes;
}

// Returns the name of the copy, or null when the server has none yet.
export async function pullBackup(remote) {
  const latest = (await remote.tool('latest-backup')).out;
  if (!latest) return null;
  // The copies are the players' data: readable by this user only.
  fs.mkdirSync(TARGET, { recursive: true, mode: 0o700 });
  fs.chmodSync(TARGET, 0o700);
  const destination = path.join(TARGET, latest);
  if (!fs.existsSync(destination)) {
    const tmp = `${destination}.part`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    const untar = spawn('tar', ['-x', '-C', tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((resolve) => untar.on('close', resolve));
    const sent = await remote.run(`tar -C '${remote.dir}/backups/${latest}' -cf - .`, { rawTo: untar.stdin });
    const code = await done;
    if (sent.code !== 0 || code !== 0) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw new Error(`could not copy the backup ${latest} from the server.`);
    }
    fs.renameSync(tmp, destination);
  }
  const notes = await checkCopy(destination);
  for (const note of notes) console.log(`  ${latest}/${note}`);
  return `${latest} -> ${path.relative(process.cwd(), destination)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { connect, requireTools } = await import('./release.mjs');
  const remote = await connect();
  await requireTools(remote);
  const result = await pullBackup(remote).catch((err) => fail(err.message));
  if (!result) fail('the server has no backup yet. Is the hakaton-backup container running? See node deploy/status.mjs.');
  console.log(`pulled and readable: ${result}`);
  process.exit(0);
}
