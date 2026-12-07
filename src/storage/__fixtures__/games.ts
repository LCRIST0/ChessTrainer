import type { Game, GameAnalysis, MoveEval, TimeClass } from '@/core/types';

let seq = 0;

export function makeGame(overrides: Partial<Game> = {}): Game {
  const n = ++seq;
  const site = overrides.site ?? 'lichess';
  const siteGameId = overrides.siteGameId ?? `g${n}`;
  return {
    id: `${site}:${siteGameId}`,
    site,
    siteGameId,
    url: `https://example.test/${siteGameId}`,
    username: 'testuser',
    playedAt: 1_700_000_000_000 + n,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'white',
    result: 'win',
    playerRating: 500,
    opponentName: 'opp',
    opponentRating: 480,
    pgn: '1. e4 e5 *',
    sanMoves: ['e4', 'e5'],
    ...overrides,
  };
}

const TIME_CLASSES: TimeClass[] = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
export const timeClassFor = (i: number): TimeClass => TIME_CLASSES[i % TIME_CLASSES.length]!;

const MOVE: MoveEval = {
  ply: 1,
  san: 'e4',
  uci: 'e2e4',
  color: 'white',
  phase: 'opening',
  before: { fen: 'start', cp: 20, depth: 10 },
  after: { fen: 'after', cp: 25, depth: 10 },
  winProbBefore: 0.52,
  winProbAfter: 0.53,
  winProbLoss: 0,
  label: 'best',
};

export function makeAnalysis(gameId: string): GameAnalysis {
  return {
    gameId,
    engine: 'stockfish-test',
    analyzedAt: 1,
    moves: [MOVE],
    summary: {
      gameId,
      accuracy: 90,
      counts: { best: 1, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    },
  };
}
