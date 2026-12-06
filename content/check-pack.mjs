#!/usr/bin/env node
// Checks content packs against docs/ugovor.md (section 9) and docs/dizajn.md (sections 3 and 9).
//
// Usage: node content/check-pack.mjs content/kotlin.json [more packs]
//
// When content/<packId>/proof/ exists, it also checks the proof: every pair has its files,
// REZULTAT.md matches the current files (same hash) and passes for the pair, and the
// texts on screen appear in the files. When content/<packId>/IZVORI.md exists, every pair
// needs its own "## <id>" section with at least one https address (task 08, criterion 6).
// Exits with 1 if any pack has a problem.

import fs from 'node:fs';
import path from 'node:path';
import { proofHash } from './proof-hash.mjs';

// docs/dizajn.md, section 3.
const ENEMY_ICONS = ['ghost', 'bomb', 'clone', 'lock', 'maze', 'mask', 'leak', 'robot', 'clock'];
const CHIP_ICONS = ['eye', 'split', 'plan', 'test', 'branch', 'two'];
// docs/dizajn.md, section 9: at least 4 pairs. Task 08 promises more: Kotlin at least 8 (criterion 1),
// "Agents and Air" at least 5 (criterion 6).
const MIN_PAIRS = { default: 4, kotlin: 8, air: 5 };
const MIN_TWO_TRAP_PAIRS = 4;
const MAX_LAST_CHAR_PAIRS = 2;
const LANG = 'en'; // decisions.md, 2026-12-06: pack texts are in English.
// Packs whose claims are proven by running code (task 08, criterion 2): the proof folder must exist.
const PROOF_REQUIRED = ['kotlin'];
// Packs whose claims rest on documentation (task 08, criterion 6): IZVORI.md must exist.
const SOURCES_REQUIRED = ['air'];

function checkSources(pack, packFile, problems, notes) {
  if (typeof pack.packId !== 'string') return;
  const file = path.join(path.dirname(packFile), pack.packId, 'IZVORI.md');
  if (!fs.existsSync(file)) {
    if (SOURCES_REQUIRED.includes(pack.packId)) problems.push(`sources: ${path.relative(process.cwd(), file)} is missing`);
    return;
  }
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  // Section body: from "## <id>" up to the next "## " heading.
  const sections = new Map();
  for (const part of text.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n');
    sections.set(part.slice(0, nl < 0 ? undefined : nl).trim(), nl < 0 ? '' : part.slice(nl));
  }
  for (const pair of pack.pairs) {
    const body = sections.get(pair.id);
    if (body === undefined) problems.push(`sources ${pair.id}: no "## ${pair.id}" section in IZVORI.md`);
    else if (!/https:\/\/\S+/.test(body)) problems.push(`sources ${pair.id}: the section has no https address`);
  }
  notes.push(`sources: ${sections.size} sections in IZVORI.md`);
}

const len = (s) => [...s].length;

function sameKeys(obj, allowed, where, problems) {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    problems.push(`${where}: must be an object`);
    return false;
  }
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) problems.push(`${where}: unknown field "${k}"`);
  return true;
}

function checkText(value, max, where, problems) {
  if (typeof value !== 'string' || value.length === 0) return problems.push(`${where}: must be a non-empty string`);
  if (len(value) > max) problems.push(`${where}: ${len(value)} characters, at most ${max} ("${value}")`);
  if (value !== value.trim()) problems.push(`${where}: spaces at the ends ("${value}")`);
  if (/[\r\n]/.test(value)) problems.push(`${where}: must be one line`);
}

function checkChip(chip, where, problems) {
  if (!sameKeys(chip, where.includes('traps') ? ['chip', 'icon', 'why'] : ['chip', 'icon'], where, problems)) return;
  if (chip.chip === undefined && chip.icon === undefined) problems.push(`${where}: needs chip, icon or both`);
  if (chip.icon !== undefined && !CHIP_ICONS.includes(chip.icon)) problems.push(`${where}.icon: "${chip.icon}" is not in the chip icon list`);
  if (chip.chip !== undefined) checkText(chip.chip, chip.icon !== undefined ? 4 : 6, `${where}.chip`, problems);
}

// Kotlin source without comments, so a chip named only in a comment does not count as used.
// Skips """...""", "..." and '...' literals; a quote nested inside a ${...} template is not handled.
// Block comments nest in Kotlin, so /* /* */ */ is one comment.
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (src.startsWith('"""', i)) {
      const end = src.indexOf('"""', i + 3);
      const stop = end < 0 ? src.length : end + 3;
      out += src.slice(i, stop);
      i = stop - 1;
    } else if (src.startsWith('/*', i)) {
      let depth = 0;
      let j = i;
      while (j < src.length) {
        if (src.startsWith('/*', j)) {
          depth++;
          j += 2;
        } else if (src.startsWith('*/', j)) {
          depth--;
          j += 2;
          if (depth === 0) break;
        } else j++;
      }
      out += ' ';
      i = j - 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else out += c;
  }
  return out;
}

// "?." vs "?:" or "as" vs "as?": the hardest traps to read (docs/dizajn.md, section 9).
function differsOnlyAtEnd(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === b) return false;
  if (a.length === b.length) return a.slice(0, -1) === b.slice(0, -1);
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.length === short.length + 1 && long.startsWith(short);
}

function checkProof(pack, packFile, problems, notes) {
  const proofDir = path.join(path.dirname(packFile), pack.packId, 'proof');
  if (typeof pack.packId !== 'string') return;
  if (!fs.existsSync(proofDir)) {
    if (PROOF_REQUIRED.includes(pack.packId)) problems.push(`proof: ${path.relative(process.cwd(), proofDir)} is missing`);
    return;
  }
  const expect = JSON.parse(fs.readFileSync(path.join(proofDir, 'expect.json'), 'utf8'));
  const rezultatPath = path.join(proofDir, 'REZULTAT.md');
  const rezultat = fs.existsSync(rezultatPath) ? fs.readFileSync(rezultatPath, 'utf8') : '';
  if (!rezultat) problems.push('proof: REZULTAT.md is missing; run run.mjs');

  const hash = rezultat.match(/Proof files hash: `([0-9a-f]+)`/)?.[1];
  const current = proofHash(proofDir);
  if (rezultat && hash !== current) problems.push(`proof: REZULTAT.md is for other files (hash ${hash}, files now ${current}); run run.mjs again`);
  if (rezultat && !/- Scope: all pairs/.test(rezultat)) problems.push('proof: REZULTAT.md is from a partial run (--only)');

  const read = (id, file) => {
    const p = path.join(proofDir, id, file);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  };
  const code = (id, file) => stripComments(read(id, file) ?? '');
  for (const pair of pack.pairs) {
    const id = pair.id;
    if (!expect[id]) {
      problems.push(`proof ${id}: no entry in expect.json`);
      continue;
    }
    const traps = Array.isArray(pair.traps) ? pair.traps : [];
    const required = ['before.kt', 'after.kt', ...traps.map((_, i) => `trap-${i + 1}.kt`)];
    for (const file of required) {
      if (!expect[id][file]) problems.push(`proof ${id}: ${file} is not in expect.json`);
      if (read(id, file) === null) problems.push(`proof ${id}: ${file} is missing`);
    }
    for (const file of Object.keys(expect[id])) {
      const row = new RegExp(`^\\| ${id} \\| ${file.replace('.', '\\.')} \\|.*\\| PASS \\|$`, 'm');
      if (!row.test(rezultat)) problems.push(`proof ${id}: ${file} has no PASS in REZULTAT.md`);
    }
    if (!new RegExp(`^\\| ${id} \\| (\\d+)/\\1 \\| PASS \\|$`, 'm').test(rezultat)) problems.push(`proof ${id}: pair has no PASS in REZULTAT.md`);

    const after = code(id, 'after.kt');
    if (typeof pair.fixed === 'string' && !after.includes(pair.fixed)) problems.push(`proof ${id}: fixed "${pair.fixed}" is not in the code of after.kt`);
    if (pair.right?.chip && !after.includes(pair.right.chip)) problems.push(`proof ${id}: right chip "${pair.right.chip}" is not in the code of after.kt`);
    traps.forEach((t, i) => {
      const file = `trap-${i + 1}.kt`;
      if (t?.chip && !code(id, file).includes(t.chip)) problems.push(`proof ${id}: trap "${t.chip}" is not in the code of ${file}`);
    });
  }
  const extra = Object.keys(expect).filter((id) => !pack.pairs.some((p) => p.id === id));
  if (extra.length) notes.push(`proof has pairs that are not in the pack: ${extra.join(', ')}`);
  if (hash === current) notes.push(`proof: hash ${current} matches REZULTAT.md`);
}

function checkPack(packFile) {
  const problems = [];
  const notes = [];
  const raw = fs.readFileSync(packFile, 'utf8');
  if (raw.charCodeAt(0) === 0xfeff) problems.push('file starts with a BOM');
  if (raw.includes('\r')) problems.push('file has CRLF line endings; packs are LF (the pack hash depends on the bytes)');
  if (/\bjava\b/i.test(raw)) problems.push('the word "Java" appears; the enemy is the bug, never the language (criterion 4)');

  let pack;
  try {
    pack = JSON.parse(raw);
  } catch (err) {
    return { problems: [`not valid JSON: ${err.message}`], notes };
  }
  if (!sameKeys(pack, ['formatVersion', 'packId', 'title', 'lang', 'pairs'], 'pack', problems)) return { problems, notes };
  if (pack.formatVersion !== 1) problems.push('formatVersion must be 1');
  if (typeof pack.packId !== 'string' || !/^[a-z0-9-]{1,40}$/.test(pack.packId)) problems.push('packId: lowercase letters, digits and "-", at most 40');
  else if (path.basename(packFile, '.json') !== pack.packId) problems.push(`packId "${pack.packId}" must match the file name`);
  if (typeof pack.title !== 'string' || !pack.title.trim()) problems.push('title must be a non-empty string');
  if (pack.lang !== LANG) problems.push(`lang must be "${LANG}"`);

  const pairs = Array.isArray(pack.pairs) ? pack.pairs : [];
  if (!Array.isArray(pack.pairs)) problems.push('pairs must be an array');
  const minPairs = MIN_PAIRS[pack.packId] ?? MIN_PAIRS.default;
  if (pairs.length < minPairs || pairs.length > 20) problems.push(`pairs: ${pairs.length}, needs ${minPairs} to 20`);

  const ids = new Set();
  const enemyIcons = new Map();
  let twoTraps = 0;
  const lastChar = [];
  pairs.forEach((pair, i) => {
    const where = `pairs[${i}]${pair?.id ? ` (${pair.id})` : ''}`;
    if (!sameKeys(pair, ['id', 'enemy', 'right', 'traps', 'fixed', 'ask'], where, problems)) return;
    if (typeof pair.id !== 'string' || !/^[a-z0-9-]+$/.test(pair.id)) problems.push(`${where}.id: lowercase letters, digits and "-"`);
    else if (ids.has(pair.id)) problems.push(`${where}.id: duplicate`);
    else ids.add(pair.id);

    if (sameKeys(pair.enemy, ['icon', 'label'], `${where}.enemy`, problems)) {
      if (!ENEMY_ICONS.includes(pair.enemy.icon)) problems.push(`${where}.enemy.icon: "${pair.enemy.icon}" is not in the enemy icon list`);
      else if (enemyIcons.has(pair.enemy.icon)) notes.push(`icon "${pair.enemy.icon}" is used by ${enemyIcons.get(pair.enemy.icon)} and ${pair.id}`);
      else enemyIcons.set(pair.enemy.icon, pair.id);
      checkText(pair.enemy.label, 12, `${where}.enemy.label`, problems);
      if (typeof pair.enemy.label === 'string' && pair.enemy.label.split(/\s+/).length > 2) problems.push(`${where}.enemy.label: more than two words`);
    }
    checkChip(pair.right, `${where}.right`, problems);
    if (!Array.isArray(pair.traps) || pair.traps.length < 1 || pair.traps.length > 2) problems.push(`${where}.traps: one or two traps`);
    else {
      if (pair.traps.length === 2) twoTraps++;
      pair.traps.forEach((t, j) => {
        checkChip(t, `${where}.traps[${j}]`, problems);
        checkText(t?.why, 80, `${where}.traps[${j}].why`, problems);
      });
      if (pair.traps.some((t) => differsOnlyAtEnd(t?.chip, pair.right?.chip))) lastChar.push(pair.id);
      const keys = [pair.right, ...pair.traps].map((c) => `${c?.chip ?? ''}|${c?.icon ?? ''}`);
      if (new Set(keys).size !== keys.length) problems.push(`${where}: two chips in the pair are the same`);
    }
    checkText(pair.fixed, 24, `${where}.fixed`, problems);
    checkText(pair.ask, 60, `${where}.ask`, problems);
  });
  if (twoTraps < MIN_TWO_TRAP_PAIRS) problems.push(`pairs with two traps: ${twoTraps}, needs at least ${MIN_TWO_TRAP_PAIRS}`);
  if (lastChar.length > MAX_LAST_CHAR_PAIRS) problems.push(`pairs with a trap that differs from the right chip only at the end: ${lastChar.join(', ')}; at most ${MAX_LAST_CHAR_PAIRS}`);

  notes.unshift(`${pairs.length} pairs, ${twoTraps} with two traps, last-character traps: ${lastChar.join(', ') || 'none'}`);
  const named = { ...pack, pairs: pairs.filter((p) => p && typeof p === 'object' && typeof p.id === 'string') };
  checkProof(named, packFile, problems, notes);
  checkSources(named, packFile, problems, notes);
  return { problems, notes };
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node content/check-pack.mjs <pack.json> [more packs]');
  process.exit(2);
}
let failed = false;
for (const file of files) {
  const { problems, notes } = checkPack(file);
  console.log(`${problems.length ? 'FAIL' : 'OK  '} ${file}`);
  for (const n of notes) console.log(`     ${n}`);
  for (const p of problems) console.log(`   - ${p}`);
  if (problems.length) failed = true;
}
process.exitCode = failed ? 1 : 0;
