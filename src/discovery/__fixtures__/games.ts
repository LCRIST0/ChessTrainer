import { DAY_MS } from '@/core/constants';
import type { Color, Game, GameAnalysis, MoveEval, Result } from '@/core/types';

export const NOW = Date.UTC(2026, 11, 8, 12);

let seq = 0;

export function game(color: Color, moves: string, result: Result, overrides: Partial<Game> = {}): Game {
  const n = ++seq;
  return {
    id: `lichess:d${n}`,
    site: 'lichess',
    siteGameId: `d${n}`,
    url: `https://example.test/d${n}`,
    username: 'me',
    playedAt: NOW - (n % 50) * DAY_MS - 1000,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: color,
    result,
    playerRating: 500,
    opponentName: 'opp',
    opponentRating: 480,
    pgn: '',
    sanMoves: moves.split(' '),
    ...overrides,
  };
}

const ITALIAN_CLASSICAL = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6';

/** As White: 11 eligible 1.e4 games, 3 eligible 1.d4 games, 2 with 1.c4, plus excluded ones. */
export const WHITE_E4 = [
  game('white', ITALIAN_CLASSICAL, 'win'),
  game('white', ITALIAN_CLASSICAL, 'win'),
  game('white', ITALIAN_CLASSICAL, 'loss'),
  game('white', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3', 'loss'),
  game('white', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3', 'draw'),
  game('white', 'e4 e5 Nf3 d6 d4', 'win'),
  game('white', 'e4 e5 Bc4 Nf6', 'loss'),
  game('white', 'e4 e5 Bc4 Nf6', 'loss'),
  game('white', 'e4 c6 d4 d5', 'win'),
  game('white', 'e4 c6 d4 d5', 'draw'),
  game('white', 'e4 c5 Nf3', 'loss'),
];
export const WHITE_D4 = [
  game('white', 'd4 d5 c4 e6', 'loss'),
  game('white', 'd4 d5 c4 e6', 'loss'),
  game('white', 'd4 d5 c4 e6', 'draw'),
];
export const WHITE_C4 = [game('white', 'c4 e5', 'win'), game('white', 'c4 e5', 'win')];
export const WHITE_EXCLUDED = [
  // Too old.
  ...[1, 2, 3].map(() => game('white', 'Nf3 d5 g3', 'win', { playedAt: NOW - 100 * DAY_MS })),
  ...[1, 2].map(() => game('white', 'd4 d5 c4 e6', 'win', { playedAt: NOW - 120 * DAY_MS })),
  // Rating gap of 700.
  game('white', 'e4 e5 Bc4 Nf6', 'win', { opponentRating: 1200 }),
  // Below half the current rating (500 now).
  game('white', 'e4 e5 Bc4 Nf6', 'win', { playerRating: 200, opponentRating: 200 }),
  // Unrated.
  game('white', 'e4 e5 Bc4 Nf6', 'win', { opponentRating: undefined }),
];

/** As Black: 4 games 1.e4 c6 (Advance), 1 game 1.e4 e5, 3 games 1.d4 d5 (Slav). */
export const BLACK = [
  game('black', 'e4 c6 d4 d5 e5', 'win'),
  game('black', 'e4 c6 d4 d5 e5', 'win'),
  game('black', 'e4 c6 d4 d5 e5', 'draw'),
  game('black', 'e4 c6 d4 d5 e5', 'loss'),
  game('black', 'e4 e5 Nf3', 'win'),
  game('black', 'd4 d5 c4 c6', 'loss'),
  game('black', 'd4 d5 c4 c6', 'loss'),
  game('black', 'd4 d5 c4 c6', 'loss'),
];

/** The newest game sets the current rating of the pool (500). */
export const NEWEST = game('black', 'e4 c6 d4 d5 e5', 'win', { playedAt: NOW - 1000 });

function ev(ply: number, uci: string, winProbLoss: number, bestMoveUci: string): MoveEval {
  return {
    ply,
    san: '?',
    uci,
    color: ply % 2 === 1 ? 'white' : 'black',
    phase: 'opening',
    before: { fen: '-', cp: 0, depth: 10, bestMoveUci },
    after: { fen: '-', cp: 0, depth: 10 },
    winProbBefore: 0.5,
    winProbAfter: 0.5 - winProbLoss,
    winProbLoss,
    label: 'good',
  };
}

export function analysis(gameId: string, moves: MoveEval[]): GameAnalysis {
  return {
    gameId,
    engine: 'stockfish-test',
    analyzedAt: NOW,
    moves,
    summary: { gameId, accuracy: 80, counts: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } },
  };
}

/**
 * The Italian games: 3.Bc4 (ply 5) is fine; 4.c3 (ply 7) loses 6-10% where
 * the engine prefers d2d4 (twice) or d2d3 (once).
 */
export const ITALIAN_ANALYSES = [
  analysis(WHITE_E4[0]!.id, [ev(5, 'f1c4', 0.01, 'f1c4'), ev(7, 'c2c3', 0.06, 'd2d4')]),
  analysis(WHITE_E4[1]!.id, [ev(5, 'f1c4', 0.0, 'f1b5'), ev(7, 'c2c3', 0.08, 'd2d4')]),
  analysis(WHITE_E4[2]!.id, [ev(5, 'f1c4', 0.02, 'f1c4'), ev(7, 'c2c3', 0.1, 'd2d3')]),
];
