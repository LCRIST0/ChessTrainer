// Builds src/import/data/openings.json from lichess-org/chess-openings (CC0).
// Output: { [epd]: [eco, name, plyCount] }, keyed by position so transpositions
// resolve to the same opening. Keep the EPD logic in sync with
// src/import/openings.ts (epdOf).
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
  const map = {};
  let rows = 0;
  let duplicates = 0;
  for (const letter of FILES) {
    const tsv = await download(letter);
    const lines = tsv.split('\n').slice(1); // skip header
    for (const line of lines) {
      if (!line.trim()) continue;
      const [eco, name, pgn] = line.split('\t');
      if (!eco || !name || !pgn) throw new Error(`${letter}.tsv: malformed row: ${line}`);
      const chess = new Chess();
      const moves = sanTokens(pgn);
      for (const san of moves) chess.move(san); // throws on bad data: fail loudly
      const epd = epdOf(chess);
      rows++;
      // Same position reached by several listed lines: keep the shortest line,
      // which is the canonical name for that position.
      const prev = map[epd];
      if (prev) {
        duplicates++;
        if (prev[2] <= moves.length) continue;
      }
      map[epd] = [eco, name, moves.length];
    }
  }
  await mkdir(dirname(OUT), { recursive: true });
  // One entry per line: readable diffs when the upstream data changes.
  const body = Object.entries(map)
    .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
    .join(',\n');
  await writeFile(OUT, `{\n${body}\n}\n`);
  console.log(`openings: ${rows} rows, ${Object.keys(map).length} positions (${duplicates} duplicates) -> ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
