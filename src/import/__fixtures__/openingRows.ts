// A few real rows from lichess-org/chess-openings, in the bundled format.
import { Chess } from 'chess.js';
import type { OpeningRow } from '../openings';

function row(eco: string, name: string, san: string): OpeningRow {
  const chess = new Chess();
  for (const m of san.split(' ')) chess.move(m);
  return [eco, name, san, chess.fen().split(' ').slice(0, 4).join(' ')];
}

export const OPENING_ROWS: OpeningRow[] = [
  row('B12', 'Caro-Kann Defense: Advance Variation', 'e4 c6 d4 d5 e5'),
  row('B10', 'Caro-Kann Defense', 'e4 c6'),
  row('B12', 'Caro-Kann Defense', 'e4 c6 d4 d5'),
  row('C00', 'French Defense', 'e4 e6'),
  row('C00', 'Horwitz Defense: French Variation', 'd4 e6 e4'),
  row('C50', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4'),
  row('C53', 'Italian Game: Classical Variation', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3'),
  row('D06', "Queen's Gambit", 'd4 d5 c4'),
  row('D30', "Queen's Gambit Declined", 'd4 d5 c4 e6'),
  row('D20', "Queen's Gambit Accepted", 'd4 d5 c4 dxc4'),
  row('D10', 'Slav Defense', 'd4 d5 c4 c6'),
  row('D00', "Queen's Pawn Game: Accelerated London System", 'd4 d5 Bf4'),
  row('A48', 'London System', 'd4 Nf6 Nf3 g6 Bf4'),
  row('B20', 'Sicilian Defense', 'e4 c5'),
  row('B00', "King's Pawn Game", 'e4'),
];
