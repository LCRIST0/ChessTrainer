// A small slice of the Lichess chess-openings list (CC0) for demo mode and UI tests.

import { Chess } from 'chess.js';
import type { OpeningCatalog, OpeningEntry } from '@/core/contracts';
import { epdOf } from '../lib/openings';

const RAW: readonly [eco: string, name: string, moves: string][] = [
  ['C20', "King's Pawn Game", 'e4 e5'],
  ['C50', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4'],
  ['C50', 'Italian Game: Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
  ['C54', 'Italian Game: Classical Variation, Giuoco Pianissimo', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3'],
  ['C55', 'Italian Game: Two Knights Defense', 'e4 e5 Nf3 Nc6 Bc4 Nf6'],
  ['C57', 'Italian Game: Two Knights Defense, Fried Liver Attack', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'],
  ['C60', 'Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'],
  ['C65', 'Ruy Lopez: Berlin Defense', 'e4 e5 Nf3 Nc6 Bb5 Nf6'],
  ['C68', 'Ruy Lopez: Exchange Variation', 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6'],
  ['C70', 'Ruy Lopez: Morphy Defense', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4'],
  ['C45', 'Scotch Game', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4'],
  ['C42', "Petrov's Defense", 'e4 e5 Nf3 Nf6'],
  ['C41', 'Philidor Defense', 'e4 e5 Nf3 d6'],
  ['C46', 'Four Knights Game', 'e4 e5 Nf3 Nc6 Nc3 Nf6'],
  ['C30', "King's Gambit", 'e4 e5 f4'],
  ['C23', "Bishop's Opening", 'e4 e5 Bc4'],
  ['C25', 'Vienna Game', 'e4 e5 Nc3'],
  ['B20', 'Sicilian Defense', 'e4 c5'],
  ['B22', 'Sicilian Defense: Alapin Variation', 'e4 c5 c3'],
  ['B23', 'Sicilian Defense: Closed', 'e4 c5 Nc3'],
  ['B90', 'Sicilian Defense: Najdorf Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'],
  ['B70', 'Sicilian Defense: Dragon Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'],
  ['B10', 'Caro-Kann Defense', 'e4 c6'],
  ['B12', 'Caro-Kann Defense: Advance Variation', 'e4 c6 d4 d5 e5'],
  ['B13', 'Caro-Kann Defense: Exchange Variation', 'e4 c6 d4 d5 exd5 cxd5'],
  ['B18', 'Caro-Kann Defense: Classical Variation', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5'],
  ['C00', 'French Defense', 'e4 e6'],
  ['C01', 'French Defense: Exchange Variation', 'e4 e6 d4 d5 exd5 exd5'],
  ['C02', 'French Defense: Advance Variation', 'e4 e6 d4 d5 e5'],
  ['B01', 'Scandinavian Defense', 'e4 d5'],
  ['B01', 'Scandinavian Defense: Main Line', 'e4 d5 exd5 Qxd5 Nc3 Qa5'],
  ['B07', 'Pirc Defense', 'e4 d6 d4 Nf6 Nc3 g6'],
  ['B06', 'Modern Defense', 'e4 g6'],
  ['B02', 'Alekhine Defense', 'e4 Nf6'],
  ['D00', "Queen's Pawn Game", 'd4 d5'],
  ['D02', "Queen's Pawn Game: London System", 'd4 d5 Nf3 Nf6 Bf4'],
  ['D06', "Queen's Gambit", 'd4 d5 c4'],
  ['D20', "Queen's Gambit Accepted", 'd4 d5 c4 dxc4'],
  ['D30', "Queen's Gambit Declined", 'd4 d5 c4 e6'],
  ['D10', 'Slav Defense', 'd4 d5 c4 c6'],
  ['E60', "King's Indian Defense", 'd4 Nf6 c4 g6'],
  ['D80', 'Grünfeld Defense', 'd4 Nf6 c4 g6 Nc3 d5'],
  ['E20', 'Nimzo-Indian Defense', 'd4 Nf6 c4 e6 Nc3 Bb4'],
  ['A56', 'Benoni Defense', 'd4 Nf6 c4 c5'],
  ['A80', 'Dutch Defense', 'd4 f5'],
  ['A10', 'English Opening', 'c4'],
  ['A20', "English Opening: King's English Variation", 'c4 e5'],
  ['A04', 'Zukertort Opening', 'Nf3'],
  ['A07', "King's Indian Attack", 'Nf3 d5 g3'],
  ['A01', 'Nimzo-Larsen Attack', 'b3'],
];

function toEntry([eco, name, moves]: (typeof RAW)[number]): OpeningEntry {
  const sanMoves = moves.split(' ');
  const chess = new Chess();
  for (const san of sanMoves) chess.move(san);
  return { eco, name, family: name.split(':')[0]!.trim(), sanMoves, epd: epdOf(chess.fen()) };
}

let cache: OpeningEntry[] | undefined;
export function catalogEntries(): OpeningEntry[] {
  cache ??= RAW.map(toEntry);
  return cache;
}

export function findOpening(name: string): OpeningEntry {
  const hit = catalogEntries().find((e) => e.name === name);
  if (!hit) throw new Error(`No catalog entry named ${name}`);
  return hit;
}

/** Same ordering promise as the real catalog: families first, then shortest lines. */
export function createMockCatalog(): OpeningCatalog {
  return {
    async search(text, limit = 20) {
      const q = text.trim().toLowerCase();
      if (!q) return [];
      return catalogEntries()
        .filter((e) => e.name.toLowerCase().includes(q) || e.family.toLowerCase().includes(q) || e.eco.toLowerCase() === q)
        .sort((a, b) => Number(b.name === b.family) - Number(a.name === a.family) || a.sanMoves.length - b.sanMoves.length)
        .slice(0, limit);
    },
    async byEpd(epd) {
      return catalogEntries().find((e) => e.epd === epd);
    },
  };
}
