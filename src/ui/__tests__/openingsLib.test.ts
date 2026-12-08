import type { RepertoireEdge } from '@/core/types';
import { DAY_MS } from '@/core/constants';
import {
  START_FEN,
  buildTree,
  colorOfLastMove,
  defaultTimeClass,
  epdOf,
  formatDueIn,
  formatLine,
  layoutTree,
  mainLineOf,
  pathTo,
  playTyped,
  ratingFor,
  sameSan,
  warningText,
} from '../lib/openings';

/** Edges for the given SAN path from the start, with the user playing `color`. */
function line(san: string[], color: 'white' | 'black', rep = 'r', share?: number): RepertoireEdge[] {
  let fen = START_FEN;
  return san.map((s, i) => {
    const played = playTyped(fen, s)!;
    const side = (i % 2 === 0) === (color === 'white') ? 'user' : 'opponent';
    const edge: RepertoireEdge = {
      id: `${rep}:${epdOf(fen)}:${played.uci}`,
      repertoireId: rep,
      fromEpd: epdOf(fen),
      fromFen: fen,
      toEpd: epdOf(played.fen),
      san: played.san,
      uci: played.uci,
      ply: i + 1,
      side,
      origin: 'manual',
      ...(side === 'opponent' && share !== undefined ? { share } : {}),
    };
    fen = played.fen;
    return edge;
  });
}

describe('opening helpers', () => {
  it('writes the engine warning exactly as the user reads it', () => {
    expect(warningText({ ply: 8, san: 'Bf5', engineWarning: { winProbLoss: 0.081, betterSan: 'Nd7' } })).toBe(
      'You usually play 4...Bf5?! here; the engine prefers 4...Nd7 (−8%)',
    );
    expect(warningText({ ply: 5, san: 'Bc4', engineWarning: { winProbLoss: 0.004, betterSan: 'Bb5' } })).toBe(
      'You usually play 3.Bc4?! here; the engine prefers 3.Bb5 (−1%)',
    );
    expect(warningText({ ply: 5, san: 'Bc4' })).toBeUndefined();
  });

  it('formats lines from either side', () => {
    expect(formatLine(['e4', 'c6', 'd4', 'd5'])).toBe('1. e4 c6 2. d4 d5');
    expect(formatLine(['d5', 'e5'], 4)).toBe('2... d5 3. e5');
    expect(formatLine([])).toBe('');
  });

  it('accepts typed moves in SAN, lenient SAN and UCI', () => {
    expect(playTyped(START_FEN, 'Nf3')?.uci).toBe('g1f3');
    expect(playTyped(START_FEN, 'nf3')?.san).toBe('Nf3');
    expect(playTyped(START_FEN, 'g1f3')?.san).toBe('Nf3');
    expect(playTyped(START_FEN, ' e4 ')?.san).toBe('e4');
    expect(playTyped(START_FEN, 'Nf6')).toBeUndefined();
    expect(playTyped(START_FEN, '')).toBeUndefined();
    const castle = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(playTyped(castle, '0-0')?.san).toBe('O-O');
    expect(sameSan('Qxf7#', 'Qxf7')).toBe(true);
  });

  it('defaults the color to whoever plays the last move of the line', () => {
    expect(colorOfLastMove(['e4', 'c6'])).toBe('black');
    expect(colorOfLastMove(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])).toBe('white');
  });

  it('prefers the Lichess rating, then Chess.com, for the build rating', () => {
    const ratings = new Map([
      ['chesscom:blitz', 1400],
      ['lichess:blitz', 1620],
      ['chesscom:rapid', 1300],
    ]);
    expect(ratingFor(ratings, 'blitz')).toEqual({ rating: 1620, site: 'lichess' });
    expect(ratingFor(ratings, 'rapid')).toEqual({ rating: 1300, site: 'chesscom' });
    expect(ratingFor(ratings, 'bullet')).toBeUndefined();
    expect(defaultTimeClass(ratings)).toBe('blitz');
    expect(defaultTimeClass(new Map([['chesscom:rapid', 1300]]))).toBe('rapid');
    expect(defaultTimeClass(new Map())).toBe('blitz');
  });

  it('lays the tree out as inline runs that split into variations', () => {
    const main = line(['e4', 'c6', 'd4', 'd5'], 'black', 'r', 0.7);
    const alt = line(['e4', 'c6', 'Nc3', 'd5'], 'black', 'r', 0.2);
    const tree = buildTree([...main, ...alt.slice(2)]);
    const root = layoutTree(tree);
    expect(root.moves.map((m) => m.edge.san)).toEqual(['e4', 'c6']);
    // Opponent replies sorted by share: d4 (70%) before Nc3 (20%).
    expect(root.branches.map((b) => b.moves.map((m) => m.edge.san))).toEqual([
      ['d4', 'd5'],
      ['Nc3', 'd5'],
    ]);
    expect(pathTo(tree, alt[3]!.id)).toEqual(['e4', 'c6', 'Nc3', 'd5']);
  });

  it('cuts transpositions instead of repeating a subtree', () => {
    const a = line(['Nf3', 'Nf6', 'g3', 'g6'], 'white');
    const b = line(['g3', 'g6', 'Nf3', 'Nf6'], 'white');
    // Both reach the same position; the second route stops there.
    const tree = buildTree([...a, ...b, ...line(['Nf3', 'Nf6', 'g3', 'g6', 'Bg2'], 'white').slice(4)]);
    const root = layoutTree(tree);
    const flat = JSON.stringify(root, (k, v) => (k === 'edge' ? v.san : k === 'toFen' ? undefined : v));
    expect(flat.match(/Bg2/g)).toHaveLength(1);
    expect(flat).toContain('"transposes":true');
  });

  it('follows the user move and the most common reply for the main line', () => {
    const edges = [...line(['e4', 'c6', 'd4', 'd5'], 'black', 'r', 0.6), ...line(['e4', 'c6', 'Nc3'], 'black', 'r', 0.3).slice(2)];
    expect(mainLineOf(edges)).toEqual(['e4', 'c6', 'd4', 'd5']);
    expect(mainLineOf(edges, 2)).toEqual(['e4', 'c6']);
  });

  it('says when the next card is due in plain words', () => {
    const now = 1_000_000;
    expect(formatDueIn(now + 30_000, now)).toBe('in a minute');
    expect(formatDueIn(now + 10 * 60_000, now)).toBe('in 10 minutes');
    expect(formatDueIn(now + 3 * 3_600_000, now)).toBe('in 3 hours');
    expect(formatDueIn(now + DAY_MS, now)).toBe('tomorrow');
    expect(formatDueIn(now + 4 * DAY_MS, now)).toBe('in 4 days');
  });
});
