import { DAY_MS, LOW_CONFIDENCE_GAMES, MIN_PATTERN_OCCURRENCES } from '@/core/constants';
import { currentRatingsFrom } from '@/core/rules';
import type { Game, GameSummary } from '@/core/types';
import { computeDashboard, openingFamily, resultCounts, type DashboardInput } from './dashboard';

const NOW = Date.UTC(2026, 11, 7, 12);
let seq = 0;

function game(o: Partial<Game> = {}): Game {
  const n = ++seq;
  const site = o.site ?? 'lichess';
  return {
    id: `${site}:t${n}`,
    site,
    siteGameId: `t${n}`,
    url: `https://example.test/t${n}`,
    username: 'me',
    playedAt: NOW - DAY_MS,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'white',
    result: 'win',
    playerRating: 1000,
    opponentName: 'opp',
    opponentRating: 1000,
    pgn: '',
    sanMoves: [],
    ...o,
  };
}

function summary(gameId: string, o: Partial<GameSummary> = {}): GameSummary {
  return {
    gameId,
    accuracy: 80,
    counts: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    ...o,
  };
}

function run(games: Game[], o: Partial<DashboardInput> = {}) {
  const newestFirst = [...games].sort((a, b) => b.playedAt - a.playedAt);
  return computeDashboard({
    games,
    summaries: [],
    filter: { range: 'last90' },
    now: NOW,
    currentRatings: currentRatingsFrom(newestFirst),
    ...o,
  });
}

describe('game selection', () => {
  it('last90 keeps only eligible recent games, without the window cap; all keeps everything', () => {
    const recent = Array.from({ length: 120 }, (_, i) => game({ playedAt: NOW - 1000 - i }));
    const old = game({ playedAt: NOW - 91 * DAY_MS });
    const unrated = game({ opponentRating: undefined });
    const gap = game({ opponentRating: 1700 });
    const belowLevel = game({ playerRating: 400, opponentRating: 400, playedAt: NOW - 50 * DAY_MS });
    const edge = game({ playedAt: NOW - 90 * DAY_MS });
    const all = [...recent, old, unrated, gap, belowLevel, edge];

    const last90 = run(all);
    expect(last90.games).toBe(121); // 120 recent + the edge game
    expect(last90.from).toBe(NOW - 90 * DAY_MS);
    expect(last90.to).toBe(NOW);

    const everything = run(all, { filter: { range: 'all' } });
    expect(everything.games).toBe(all.length);
    expect(everything.from).toBeUndefined();
    expect(everything.to).toBe(NOW);
  });

  it('applies site and time class filters in both ranges', () => {
    const all = [
      game({ site: 'lichess', timeClass: 'blitz' }),
      game({ site: 'lichess', timeClass: 'rapid' }),
      game({ site: 'chesscom', timeClass: 'blitz' }),
      game({ site: 'chesscom', timeClass: 'blitz', playedAt: NOW - 200 * DAY_MS }),
    ];
    expect(run(all, { filter: { range: 'last90', site: 'chesscom' } }).games).toBe(1);
    expect(run(all, { filter: { range: 'all', site: 'chesscom' } }).games).toBe(2);
    expect(run(all, { filter: { range: 'all', timeClass: 'blitz' } }).games).toBe(3);
    expect(run(all, { filter: { range: 'last90', site: 'lichess', timeClass: 'rapid' } }).games).toBe(1);
  });

  it('echoes the filter', () => {
    const filter = { range: 'all', site: 'lichess' } as const;
    expect(run([], { filter }).filter).toEqual(filter);
  });
});

describe('results', () => {
  it('scores per color with draws as half a point', () => {
    const stats = run([
      game({ playerColor: 'white', result: 'win' }),
      game({ playerColor: 'white', result: 'draw' }),
      game({ playerColor: 'white', result: 'loss' }),
      game({ playerColor: 'white', result: 'draw' }),
      game({ playerColor: 'black', result: 'loss' }),
    ]);
    expect(stats.byColor.white).toEqual({ games: 4, wins: 1, draws: 2, losses: 1, score: 0.5 });
    expect(stats.byColor.black).toEqual({ games: 1, wins: 0, draws: 0, losses: 1, score: 0 });
  });

  it('gives a 0 score for no games', () => {
    expect(resultCounts([])).toEqual({ games: 0, wins: 0, draws: 0, losses: 0, score: 0 });
  });
});

describe('openings', () => {
  it('takes the family from the text before the first colon', () => {
    expect(openingFamily('Sicilian Defense: Najdorf Variation')).toBe('Sicilian Defense');
    expect(openingFamily('Queen\'s Gambit Declined: Exchange Variation: Positional Line')).toBe(
      "Queen's Gambit Declined",
    );
    expect(openingFamily('Italian Game')).toBe('Italian Game');
    expect(openingFamily(undefined)).toBe('Unknown');
    expect(openingFamily('  ')).toBe('Unknown');
  });

  it('groups families per color, most played first, with variations most played first', () => {
    const najdorf = 'Sicilian Defense: Najdorf Variation';
    const dragon = 'Sicilian Defense: Dragon Variation';
    const stats = run([
      game({ playerColor: 'black', openingName: najdorf, eco: 'B90', result: 'win' }),
      game({ playerColor: 'black', openingName: dragon, eco: 'B70', result: 'loss' }),
      game({ playerColor: 'black', openingName: dragon, eco: 'B70', result: 'draw' }),
      game({ playerColor: 'black', openingName: dragon, eco: 'B72', result: 'win' }),
      game({ playerColor: 'white', openingName: najdorf, eco: 'B90', result: 'win' }),
      game({ playerColor: 'white', openingName: 'Italian Game', eco: 'C50' }),
      game({ playerColor: 'white', openingName: 'Italian Game', eco: 'C50' }),
      game({ playerColor: 'white' }),
    ]);

    expect(stats.openings.map((o) => [o.color, o.family, o.results.games])).toEqual([
      ['black', 'Sicilian Defense', 4],
      ['white', 'Italian Game', 2],
      ['white', 'Sicilian Defense', 1],
      ['white', 'Unknown', 1],
    ]);

    const blackSicilian = stats.openings[0]!;
    expect(blackSicilian.results).toEqual({ games: 4, wins: 2, draws: 1, losses: 1, score: 0.625 });
    expect(blackSicilian.lowConfidence).toBe(false);
    expect(blackSicilian.variations).toEqual([
      {
        name: dragon,
        eco: 'B70',
        results: { games: 3, wins: 1, draws: 1, losses: 1, score: 0.5 },
        lowConfidence: false,
      },
      {
        name: najdorf,
        eco: 'B90',
        results: { games: 1, wins: 1, draws: 0, losses: 0, score: 1 },
        lowConfidence: true,
      },
    ]);

    const unknown = stats.openings[3]!;
    expect(unknown.variations).toEqual([]);
    expect(unknown.lowConfidence).toBe(true);
  });

  it('marks families low confidence below MIN_PATTERN_OCCURRENCES', () => {
    const name = 'French Defense: Advance Variation';
    const few = Array.from({ length: MIN_PATTERN_OCCURRENCES - 1 }, () => game({ openingName: name }));
    expect(run(few).openings[0]!.lowConfidence).toBe(true);
    const enough = [...few, game({ openingName: name })];
    const fam = run(enough).openings[0]!;
    expect(fam.lowConfidence).toBe(false);
    expect(fam.variations[0]!.lowConfidence).toBe(false);
  });
});

describe('phases and analysis', () => {
  it('weights phase accuracy by moves and ignores summaries without phase fields', () => {
    const a = game();
    const b = game();
    const legacy = game();
    const stats = run([a, b, legacy], {
      summaries: [
        summary(a.id, {
          phaseAccuracy: { opening: 90, middlegame: 60 },
          phaseMoves: { opening: 10, middlegame: 30 },
          firstMistakePhase: 'middlegame',
        }),
        summary(b.id, {
          phaseAccuracy: { opening: 50, middlegame: 80, endgame: 70 },
          phaseMoves: { opening: 30, middlegame: 10, endgame: 5 },
          firstMistakePhase: 'opening',
        }),
        summary(legacy.id, { firstMistakePhase: 'middlegame' }),
      ],
    });

    expect(stats.analyzedGames).toBe(3);
    const [opening, middlegame, endgame] = stats.phases;
    expect(stats.phases.map((p) => p.phase)).toEqual(['opening', 'middlegame', 'endgame']);
    expect(opening!.moves).toBe(40);
    expect(opening!.accuracy).toBeCloseTo((90 * 10 + 50 * 30) / 40);
    expect(middlegame!.moves).toBe(40);
    expect(middlegame!.accuracy).toBeCloseTo((60 * 30 + 80 * 10) / 40);
    expect(endgame!.moves).toBe(5);
    expect(endgame!.accuracy).toBe(70);

    expect(opening!.firstMistakeShare).toBeCloseTo(1 / 3);
    expect(middlegame!.firstMistakeShare).toBeCloseTo(2 / 3);
    expect(endgame!.firstMistakeShare).toBe(0);
  });

  it('counts only summaries of selected games', () => {
    const inRange = game();
    const old = game({ playedAt: NOW - 120 * DAY_MS });
    const stats = run([inRange, old], {
      summaries: [
        summary(inRange.id, { firstMistakePhase: 'endgame' }),
        summary(old.id, { firstMistakePhase: 'opening' }),
        summary('lichess:not-imported', { firstMistakePhase: 'opening' }),
      ],
    });
    expect(stats.games).toBe(1);
    expect(stats.analyzedGames).toBe(1);
    expect(stats.phases[2]!.firstMistakeShare).toBe(1);
    expect(stats.phases[0]!.firstMistakeShare).toBe(0);
  });

  it('is low confidence below LOW_CONFIDENCE_GAMES analyzed games', () => {
    const games = Array.from({ length: LOW_CONFIDENCE_GAMES }, () => game());
    const summaries = games.map((g) => summary(g.id));
    expect(run(games, { summaries: summaries.slice(1) }).lowConfidence).toBe(true);
    expect(run(games, { summaries }).lowConfidence).toBe(false);
  });

  it('averages theory ply, counting 0 only for games with an opening name', () => {
    const named = game({ openingName: 'Italian Game', openingPly: 6 });
    const leftAtOnce = game({ openingName: 'Van Geet Opening' });
    const unnamed = game();
    const legacy = game({ openingName: 'Italian Game' });
    const stats = run([named, leftAtOnce, unnamed, legacy], {
      summaries: [
        summary(named.id, { theoryPly: 6 }),
        summary(leftAtOnce.id, { theoryPly: 0 }),
        summary(unnamed.id, { theoryPly: 0 }),
        summary(legacy.id),
      ],
    });
    expect(stats.averageTheoryPly).toBe(3);
    expect(run([unnamed], { summaries: [summary(unnamed.id, { theoryPly: 0 })] }).averageTheoryPly).toBeUndefined();
  });

  it('returns zeros without NaN for no games', () => {
    const stats = run([]);
    expect(stats.games).toBe(0);
    expect(stats.analyzedGames).toBe(0);
    expect(stats.lowConfidence).toBe(true);
    expect(stats.byColor.white.score).toBe(0);
    expect(stats.openings).toEqual([]);
    expect(stats.averageTheoryPly).toBeUndefined();
    expect(stats.phases).toEqual([
      { phase: 'opening', moves: 0, firstMistakeShare: 0 },
      { phase: 'middlegame', moves: 0, firstMistakeShare: 0 },
      { phase: 'endgame', moves: 0, firstMistakeShare: 0 },
    ]);
    expect(JSON.stringify(stats)).not.toContain('NaN');
    expect(JSON.stringify(stats)).not.toContain('null');
  });
});
