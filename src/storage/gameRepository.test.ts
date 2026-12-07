import { DAY_MS, WINDOW_CAP } from '@/core/constants';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { createDatabase, type ChessTrainerDB } from './db';
import { DexieGameRepository } from './gameRepository';
import { makeAnalysis, makeGame, timeClassFor } from './__fixtures__/games';

const NOW = Date.UTC(2026, 11, 7, 12);

let db: ChessTrainerDB;
let repo: DexieGameRepository;

beforeEach(() => {
  db = createDatabase(`test-${crypto.randomUUID()}`);
  repo = new DexieGameRepository(db);
});

afterEach(async () => {
  await db.delete();
});

describe('DexieGameRepository: games', () => {
  it('upserts by id and counts only new games', async () => {
    const a = makeGame();
    const b = makeGame();
    expect(await repo.upsertGames([a, b])).toBe(2);
    expect(await repo.upsertGames([{ ...a, result: 'loss' }, makeGame()])).toBe(1);
    expect(await repo.upsertGames([])).toBe(0);
    expect((await repo.getGame(a.id))?.result).toBe('loss');
    expect(await repo.countGames()).toBe(3);
  });

  it('lists newest first with site, time class, since and limit filters', async () => {
    await repo.upsertGames([
      makeGame({ site: 'lichess', playedAt: 100, timeClass: 'blitz' }),
      makeGame({ site: 'chesscom', playedAt: 200, timeClass: 'blitz' }),
      makeGame({ site: 'lichess', playedAt: 300, timeClass: 'rapid' }),
      makeGame({ site: 'lichess', playedAt: 400, timeClass: 'blitz' }),
    ]);
    const times = async (f?: Parameters<typeof repo.listGames>[0]) =>
      (await repo.listGames(f)).map((g) => g.playedAt);

    expect(await times()).toEqual([400, 300, 200, 100]);
    expect(await times({ site: 'lichess' })).toEqual([400, 300, 100]);
    expect(await times({ site: 'lichess', since: 300 })).toEqual([400, 300]);
    expect(await times({ since: 150 })).toEqual([400, 300, 200]);
    expect(await times({ timeClass: 'blitz' })).toEqual([400, 200, 100]);
    expect(await times({ site: 'lichess', timeClass: 'blitz', limit: 1 })).toEqual([400]);
    expect(await repo.countGames({ site: 'chesscom' })).toBe(1);
    expect(await repo.countGames({ timeClass: 'blitz', since: 150 })).toBe(2);
  });
});

describe('DexieGameRepository: analyzed window', () => {
  it('keeps only the last 90 days', async () => {
    const inside = makeGame({ playedAt: NOW - 89 * DAY_MS });
    const edge = makeGame({ playedAt: NOW - 90 * DAY_MS });
    const outside = makeGame({ playedAt: NOW - 91 * DAY_MS });
    await repo.upsertGames([outside, inside, edge]);
    expect((await repo.getAnalyzedWindow(NOW)).map((g) => g.id)).toEqual([inside.id, edge.id]);
  });

  it('caps at WINDOW_CAP games in total across time classes, newest first', async () => {
    const games = Array.from({ length: 250 }, (_, i) =>
      makeGame({ playedAt: NOW - i * 60_000, timeClass: timeClassFor(i), site: i % 2 ? 'lichess' : 'chesscom' }),
    );
    await repo.upsertGames(games);
    const window = await repo.getAnalyzedWindow(NOW);
    expect(window).toHaveLength(WINDOW_CAP);
    expect(window.map((g) => g.id)).toEqual(games.slice(0, WINDOW_CAP).map((g) => g.id));
    expect(new Set(window.map((g) => g.timeClass)).size).toBe(5);
  });

  it('uses what exists when there are fewer than WINDOW_CAP games', async () => {
    await repo.upsertGames(Array.from({ length: 12 }, (_, i) => makeGame({ playedAt: NOW - i * DAY_MS })));
    expect(await repo.getAnalyzedWindow(NOW)).toHaveLength(12);
  });

  it('applies the rating rules before the cap: own-rating floor per pool, 600-point gap, unrated', async () => {
    // Current Chess.com rapid rating is 500 (the newest game of that pool).
    const latest = makeGame({ site: 'chesscom', timeClass: 'rapid', playedAt: NOW - 1000, playerRating: 500, opponentRating: 510 });
    const fill = Array.from({ length: WINDOW_CAP }, (_, i) =>
      makeGame({ site: 'chesscom', timeClass: 'rapid', playedAt: NOW - (i + 100) * 60_000, playerRating: 300, opponentRating: 320 }),
    );
    const belowOwnLevel = makeGame({ site: 'chesscom', timeClass: 'rapid', playedAt: NOW - 2000, playerRating: 240, opponentRating: 250 });
    const gap = makeGame({ site: 'chesscom', timeClass: 'rapid', playedAt: NOW - 3000, playerRating: 500, opponentRating: 1150 });
    const unrated = makeGame({ site: 'chesscom', timeClass: 'rapid', playedAt: NOW - 4000, opponentRating: undefined });
    // Another pool: a low blitz rating is judged against blitz, not rapid.
    const blitz = makeGame({ site: 'chesscom', timeClass: 'blitz', playedAt: NOW - 5000, playerRating: 200, opponentRating: 210 });
    await repo.upsertGames([latest, belowOwnLevel, gap, unrated, blitz, ...fill]);

    expect((await repo.currentRatings()).get('chesscom:rapid')).toBe(500);
    const ids = (await repo.getAnalyzedWindow(NOW)).map((g) => g.id);
    expect(ids).toHaveLength(WINDOW_CAP);
    expect(ids.slice(0, 2)).toEqual([latest.id, blitz.id]);
    expect(ids).not.toContain(belowOwnLevel.id);
    expect(ids).not.toContain(gap.id);
    expect(ids).not.toContain(unrated.id);
  });
});

describe('DexieGameRepository: analyses', () => {
  it('saves, reads and lists summaries for given ids or all', async () => {
    await repo.saveAnalysis(makeAnalysis('a'));
    await repo.saveAnalysis(makeAnalysis('b'));
    expect((await repo.getAnalysis('a'))?.moves).toHaveLength(1);
    expect((await repo.listSummaries(['b', 'missing'])).map((s) => s.gameId)).toEqual(['b']);
    expect((await repo.listSummaries()).map((s) => s.gameId).sort()).toEqual(['a', 'b']);
  });

  it('prunes per-move evals outside the window and keeps summaries', async () => {
    const recent = Array.from({ length: WINDOW_CAP }, (_, i) => makeGame({ playedAt: NOW - i * 60_000 }));
    const beyondCap = makeGame({ playedAt: NOW - 10 * DAY_MS });
    const tooOld = makeGame({ playedAt: NOW - 120 * DAY_MS });
    await repo.upsertGames([...recent, beyondCap, tooOld]);
    for (const g of [recent[0]!, beyondCap, tooOld]) await repo.saveAnalysis(makeAnalysis(g.id));

    expect(await repo.pruneOutsideWindow(NOW)).toBe(2);
    expect((await repo.getAnalysis(recent[0]!.id))?.moves).toHaveLength(1);
    for (const g of [beyondCap, tooOld]) {
      const a = await repo.getAnalysis(g.id);
      expect(a).toBeDefined();
      expect(a).not.toHaveProperty('moves');
      expect(a?.summary.accuracy).toBe(90);
    }
    expect(await repo.listSummaries()).toHaveLength(3);
    expect(await repo.pruneOutsideWindow(NOW)).toBe(0); // idempotent
  });
});

describe('DexieGameRepository: sync state', () => {
  it('stores state per site and username', async () => {
    await repo.setSyncState({ site: 'lichess', username: 'a', lastGameAt: 5, lastSyncAt: 6 });
    await repo.setSyncState({ site: 'chesscom', username: 'a', lastGameAt: 7 });
    expect(await repo.getSyncState('lichess', 'a')).toEqual({
      site: 'lichess',
      username: 'a',
      lastGameAt: 5,
      lastSyncAt: 6,
    });
    expect((await repo.getSyncState('chesscom', 'a'))?.lastGameAt).toBe(7);
    expect(await repo.getSyncState('lichess', 'b')).toBeUndefined();
  });

  it('isolates databases created with different names', async () => {
    const other = createDatabase(`test-${crypto.randomUUID()}`);
    await repo.upsertGames([makeGame()]);
    expect(await new DexieGameRepository(other).countGames()).toBe(0);
    await other.delete();
  });
});

describe('DexieGameRepository: logging', () => {
  let sink: MemorySink;
  beforeEach(() => {
    resetLogging(); // drop entries buffered by earlier tests
    sink = new MemorySink();
    configureLogging({ sinks: [sink] });
  });
  afterEach(() => resetLogging());

  const byEvent = (event: string) => sink.snapshot().filter((e) => e.event === event);

  it('logs upserts and only non-empty prunes', async () => {
    const g = makeGame({ playedAt: NOW - 120 * DAY_MS });
    await repo.upsertGames([g, makeGame({ playedAt: NOW })]);
    await repo.upsertGames([g]);
    expect(byEvent('storage.upsert').map((e) => e.data)).toEqual([
      { count: 2, new: 2 },
      { count: 1, new: 0 },
    ]);

    await repo.saveAnalysis(makeAnalysis(g.id));
    await repo.pruneOutsideWindow(NOW);
    await repo.pruneOutsideWindow(NOW);
    expect(byEvent('storage.pruned')).toEqual([
      expect.objectContaining({ level: 'info', scope: 'storage', data: { count: 1 } }),
    ]);
  });

  it('logs and rethrows Dexie failures', async () => {
    db.close();
    await expect(repo.upsertGames([makeGame()])).rejects.toMatchObject({ name: 'DatabaseClosedError' });
    expect(byEvent('storage.upsert_failed')).toEqual([
      expect.objectContaining({
        level: 'error',
        data: { count: 1 },
        error: expect.objectContaining({ name: 'DatabaseClosedError' }),
      }),
    ]);
  });
});
