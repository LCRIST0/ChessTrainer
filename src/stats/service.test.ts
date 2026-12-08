import { DAY_MS } from '@/core/constants';
import type { GameFilter, GameRepository } from '@/core/contracts';
import type { Game, GameAnalysis, Site, SyncState } from '@/core/types';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { createDatabase, type ChessTrainerDB } from '@/storage/db';
import { DexieGameRepository } from '@/storage/gameRepository';
import { createStatsService } from './service';

const NOW = Date.UTC(2026, 11, 7, 12);
let seq = 0;

function game(o: Partial<Game> = {}): Game {
  const n = ++seq;
  const site = o.site ?? 'lichess';
  return {
    id: `${site}:s${n}`,
    site,
    siteGameId: `s${n}`,
    url: `https://example.test/s${n}`,
    username: 'me',
    playedAt: NOW - DAY_MS - n,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'white',
    result: 'win',
    playerRating: 1000,
    opponentRating: 1000,
    opponentName: 'opp',
    pgn: '',
    sanMoves: [],
    ...o,
  };
}

let db: ChessTrainerDB;
let repo: DexieGameRepository;
let memory: MemorySink;

beforeEach(() => {
  resetLogging();
  memory = new MemorySink();
  configureLogging({ sinks: [memory] });
  db = createDatabase(`stats-${crypto.randomUUID()}`);
  repo = new DexieGameRepository(db);
});

afterEach(async () => {
  resetLogging();
  await db.delete();
});

async function seed() {
  const games = [
    game({ openingName: 'Italian Game', eco: 'C50', result: 'win' }),
    game({ playerColor: 'black', result: 'draw' }),
    // Below half the current rating of the pool: out of last90, in 'all'.
    game({ playerRating: 300, opponentRating: 300, playedAt: NOW - 30 * DAY_MS }),
    game({ playedAt: NOW - 200 * DAY_MS, result: 'loss' }),
    game({ site: 'chesscom', timeClass: 'rapid', result: 'loss' }),
  ];
  await repo.upsertGames(games);
  await repo.saveAnalysis({
    gameId: games[0]!.id,
    engine: 'test',
    analyzedAt: NOW,
    summary: {
      gameId: games[0]!.id,
      accuracy: 85,
      counts: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      phaseAccuracy: { middlegame: 75 },
      phaseMoves: { middlegame: 20 },
      firstMistakePhase: 'middlegame',
      theoryPly: 8,
    },
  });
  return games;
}

describe('createStatsService', () => {
  it('computes the dashboard from the repository with the rating rules in last90', async () => {
    await seed();
    const stats = createStatsService(repo);

    const last90 = await stats.getDashboard({ range: 'last90' }, NOW);
    expect(last90.games).toBe(3);
    expect(last90.analyzedGames).toBe(1);
    expect(last90.byColor.white.games).toBe(2);
    expect(last90.byColor.black).toMatchObject({ games: 1, draws: 1, score: 0.5 });
    expect(last90.phases[1]).toEqual({ phase: 'middlegame', accuracy: 75, moves: 20, firstMistakeShare: 1 });
    expect(last90.averageTheoryPly).toBe(8);
    expect(last90.from).toBe(NOW - 90 * DAY_MS);

    const all = await stats.getDashboard({ range: 'all' }, NOW);
    expect(all.games).toBe(5);
    expect(all.from).toBeUndefined();

    const lichess = await stats.getDashboard({ range: 'all', site: 'lichess' }, NOW);
    expect(lichess.games).toBe(4);
    const rapid = await stats.getDashboard({ range: 'last90', timeClass: 'rapid' }, NOW);
    expect(rapid.games).toBe(1);

    const logged = memory.snapshot().filter((e) => e.event === 'stats.computed');
    expect(logged).toHaveLength(4);
    expect(logged[0]).toMatchObject({ level: 'debug', scope: 'storage' });
    expect(logged[0]!.data).toMatchObject({ range: 'last90', games: 3, analyzedGames: 1 });
    expect(typeof logged[0]!.data!.ms).toBe('number');
  });

  it('falls back to ratings derived from listGames when the repo has no currentRatings', async () => {
    await seed();
    // A repository without currentRatings (older contract): the service must still work.
    const plain = {
      upsertGames: (g: Game[]) => repo.upsertGames(g),
      getGame: (id: string) => repo.getGame(id),
      listGames: (f?: GameFilter) => repo.listGames(f),
      countGames: (f?: GameFilter) => repo.countGames(f),
      getAnalyzedWindow: (n?: number) => repo.getAnalyzedWindow(n),
      saveAnalysis: (a: GameAnalysis) => repo.saveAnalysis(a),
      getAnalysis: (id: string) => repo.getAnalysis(id),
      listSummaries: (ids?: string[]) => repo.listSummaries(ids),
      pruneOutsideWindow: (n?: number) => repo.pruneOutsideWindow(n),
      getSyncState: (s: Site, u: string) => repo.getSyncState(s, u),
      setSyncState: (s: SyncState) => repo.setSyncState(s),
    };
    const stats = await createStatsService(plain as unknown as GameRepository).getDashboard({ range: 'last90' }, NOW);
    expect(stats.games).toBe(3);
  });

  it('logs and rethrows when loading fails', async () => {
    const broken = { listGames: () => Promise.reject(new Error('boom')) } as unknown as GameRepository;
    await expect(createStatsService(broken).getDashboard({ range: 'all' }, NOW)).rejects.toThrow('boom');
    const failed = memory.snapshot().find((e) => e.event === 'stats.failed');
    expect(failed).toMatchObject({ level: 'error', error: { message: 'boom' } });
  });
});
