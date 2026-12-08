// Builds src/import/data/openings.json from lichess-org/chess-openings (CC0).
// Output: one row per listed line, [eco, name, "e4 e5 Nf3", epd], in upstream
// order. Both the opening lookup (EPD -> name, so transpositions resolve to the
// same opening) and the opening catalog (search by name, SAN moves for the
// trainer) are derived from this one file at load time, without replaying moves.
// Keep the EPD logic in sync with src/import/openings.ts (epdOf).
import { Chess } from 'chess.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const FILES = ['a', 'b', 'c', 'd', 'e'];
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/import/data/openings.json');

const epdOf = (chess) => chess.fen().split(' ').slice(0, 4).join(' ');

/** "1. e4 e5 2. Nf3" -> ["e4", "e5", "Nf3"] */
const sanTokens = (pgn) =>
  pgn
    .split(/\s+/)
    .filter((t) => t && !/^\d+\.+$/.test(t))
    .map((t) => t.replace(/^\d+\.+/, ''));

async function download(letter) {
  const res = await fetch(`${BASE}/${letter}.tsv`);
  if (!res.ok) throw new Error(`GET ${letter}.tsv failed: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const rows = [];
  const positions = new Set();
  for (const letter of FILES) {
    const tsv = await download(letter);
    const lines = tsv.split('\n').slice(1); // skip header
    for (const line of lines) {
      if (!line.trim()) continue;
      const [eco, name, pgn] = line.split('\t');
      if (!eco || !name || !pgn) throw new Error(`${letter}.tsv: malformed row: ${line}`);
      const chess = new Chess();
      const moves = sanTokens(pgn);
      // Re-emit SAN as chess.js writes it, so consumers can compare strings directly.
      const san = moves.map((m) => chess.move(m).san); // throws on bad data: fail loudly
      const epd = epdOf(chess);
      positions.add(epd);
      rows.push([eco, name, san.join(' '), epd]);
    }
  }
  await mkdir(dirname(OUT), { recursive: true });
  // One row per line: readable diffs when the upstream data changes.
  const body = rows.map((r) => JSON.stringify(r)).join(',\n');
  await writeFile(OUT, `[\n${body}\n]\n`);
  console.log(`openings: ${rows.length} rows, ${positions.size} positions -> ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
