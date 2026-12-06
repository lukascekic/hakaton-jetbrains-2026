// Hash of a proof folder: expect.json and every .kt file of every pair it lists.
// run.mjs writes it into REZULTAT.md; check-pack.mjs recomputes it to see that REZULTAT.md is current.
// CRLF is read as LF, so a checkout with other line endings gives the same hash.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function proofHash(proofDir) {
  const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const expectText = read(path.join(proofDir, 'expect.json'));
  const h = createHash('sha256');
  h.update(`expect.json\n${expectText}\n`);
  for (const pair of Object.keys(JSON.parse(expectText)).sort()) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(proofDir, pair));
    } catch {
      // A missing pair folder still changes the hash, through the names that are absent.
    }
    for (const file of files.filter((f) => f.endsWith('.kt')).sort()) {
      h.update(`${pair}/${file}\n${read(path.join(proofDir, pair, file))}\n`);
    }
  }
  return h.digest('hex').slice(0, 16);
}
