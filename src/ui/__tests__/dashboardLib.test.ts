import { DAY_MS } from '@/core/constants';
import type { Game, GameSummary } from '@/core/types';
import {
  filterFromParams,
  paramsFromFilter,
  percent,
  scopeLabel,
  sortOpenings,
  theoryExitMove,
} from '../lib/dashboard';
import { computeDashboard } from '../mocks/mockStats';

const NOW = Date.UTC(2026, 11, 7);

function game(id: string, over: Partial<Game> = {}): Game {
  return {
    id,
    site: 'lichess',
    siteGameId: id,
    url: '',
    username: 'me',
    playedAt: NOW - DAY_MS,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'white',
    result: 'win',
    playerRating: 1500,
    opponentName: 'x',
    opponentRating: 1500,
    pgn: '',
    sanMoves: [],
    openingName: 'Italian Game: Two Knights Defense',
    ...over,
  };
}

function summary(gameId: string, over: Partial<GameSummary> = {}): GameSummary {
  return {
    gameId,
    accuracy: 80,
    counts: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    ...over,
  };
}

describe('dashboard URL filter', () => {
  it('round-trips and ignores unknown values', () => {
    expect(filterFromParams(new URLSearchParams(''))).toEqual({ range: 'last90' });
    expect(filterFromParams(new URLSearchParams('range=bogus&site=fics&tc=hyper'))).toEqual({ range: 'last90' });
    const filter = filterFromParams(new URLSearchParams('range=all&site=chesscom&tc=rapid'));
    expect(filter).toEqual({ range: 'all', site: 'chesscom', timeClass: 'rapid' });
    expect(paramsFromFilter(filter).toString()).toBe('range=all&site=chesscom&tc=rapid');
    expect(paramsFromFilter({ range: 'last90' }).toString()).toBe('');
  });
});

describe('dashboard formatting', () => {
  it('converts the last theory ply to the move where play leaves book', () => {
    expect(theoryExitMove(0)).toBe(1); // no theory: move 1
    expect(theoryExitMove(6)).toBe(4); // book through 3...x, out of book on 4.
    expect(theoryExitMove(7)).toBe(4); // book through 4., Black's 4... is out
    expect(theoryExitMove(9.4)).toBe(5);
  });

  it('labels scope and percentages', () => {
    expect(scopeLabel({ filter: { range: 'last90' }, games: 84 })).toBe('Last 90 days · 84 games');
    expect(scopeLabel({ filter: { range: 'all' }, games: 1 })).toBe('All time · 1 game');
    expect(percent(0.625)).toBe('63%');
  });

  it('sorts openings with stable tie-breaks', () => {
    const fam = (family: string, games: number, score: number) => ({
      family,
      color: 'white' as const,
      results: { games, wins: 0, draws: 0, losses: 0, score },
      lowConfidence: false,
      variations: [],
    });
    const list = [fam('B', 2, 0.5), fam('A', 2, 0.5), fam('C', 5, 0.5), fam('D', 1, 1)];
    expect(sortOpenings(list, 'games', 'desc').map((f) => f.family)).toEqual(['C', 'A', 'B', 'D']);
    expect(sortOpenings(list, 'score', 'desc').map((f) => f.family)).toEqual(['D', 'C', 'A', 'B']);
    expect(sortOpenings(list, 'score', 'asc').map((f) => f.family)).toEqual(['C', 'A', 'B', 'D']);
  });
});

describe('computeDashboard (mock StatsService)', () => {
  const games = [
    game('a', { result: 'win' }),
    game('b', { result: 'draw', openingName: 'Italian Game: Fried Liver Attack' }),
    game('c', { result: 'loss', playerColor: 'black', openingName: undefined }),
    game('old', { playedAt: NOW - 120 * DAY_MS, result: 'loss' }),
    game('gap', { opponentRating: 2200 }),
    game('rapid', { timeClass: 'rapid', site: 'chesscom' }),
  ];
  const summaries = [
    summary('a', {
      phaseAccuracy: { opening: 90, middlegame: 70 },
      phaseMoves: { opening: 2, middlegame: 6 },
      theoryPly: 6,
      firstMistakePhase: 'middlegame',
    }),
    summary('b', { phaseAccuracy: { opening: 60 }, phaseMoves: { opening: 2 }, theoryPly: 10, firstMistakePhase: 'opening' }),
    // Saved before phase fields existed.
    summary('c'),
    summary('old', { phaseAccuracy: { endgame: 10 }, phaseMoves: { endgame: 5 }, theoryPly: 2 }),
  ];

  it('counts only eligible games in the last 90 days', () => {
    const s = computeDashboard(games, summaries, { range: 'last90' }, NOW);
    expect(s.games).toBe(4); // not "old", not "gap"
    expect(s.analyzedGames).toBe(3);
    expect(s.lowConfidence).toBe(true);
    expect(s.from).toBe(NOW - 90 * DAY_MS);
    expect(s.byColor.white).toEqual({ games: 3, wins: 2, draws: 1, losses: 0, score: 2.5 / 3 });
    expect(s.byColor.black).toEqual({ games: 1, wins: 0, draws: 0, losses: 1, score: 0 });
  });

  it('counts every game for all time', () => {
    const s = computeDashboard(games, summaries, { range: 'all' }, NOW);
    expect(s.games).toBe(6);
    expect(s.from).toBeUndefined();
  });

  it('applies site and time class filters', () => {
    expect(computeDashboard(games, summaries, { range: 'all', site: 'chesscom' }, NOW).games).toBe(1);
    expect(computeDashboard(games, summaries, { range: 'all', timeClass: 'blitz' }, NOW).games).toBe(5);
  });

  it('groups openings by family and color with variations', () => {
    const s = computeDashboard(games, summaries, { range: 'last90' }, NOW);
    expect(s.openings.map((o) => `${o.family}/${o.color}/${o.results.games}`)).toEqual([
      'Italian Game/white/3',
      'Unknown/black/1',
    ]);
    const italian = s.openings[0]!;
    expect(italian.lowConfidence).toBe(false);
    expect(italian.variations.map((v) => [v.name, v.results.games, v.lowConfidence])).toEqual([
      ['Italian Game: Two Knights Defense', 2, true],
      ['Italian Game: Fried Liver Attack', 1, true],
    ]);
  });

  it('weights phase accuracy by moves and skips summaries without phase data', () => {
    const s = computeDashboard(games, summaries, { range: 'last90' }, NOW);
    const [opening, middlegame, endgame] = s.phases;
    expect(opening).toEqual({ phase: 'opening', accuracy: 75, moves: 4, firstMistakeShare: 1 / 3 });
    expect(middlegame).toEqual({ phase: 'middlegame', accuracy: 70, moves: 6, firstMistakeShare: 1 / 3 });
    expect(endgame).toEqual({ phase: 'endgame', moves: 0, firstMistakeShare: 0 });
    expect(s.averageTheoryPly).toBe(8);
  });
});
