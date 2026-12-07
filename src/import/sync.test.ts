import type { FetchOptions, GameSource, SyncProgress } from '@/core/contracts';
import type { Game } from '@/core/types';
import { createDatabase, type ChessTrainerDB } from '@/storage/db';
import { DexieGameRepository } from '@/storage/gameRepository';
import { makeGame } from '@/storage/__fixtures__/games';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import archives from './__fixtures__/chesscom-archives.json';
import oct from './__fixtures__/chesscom-2025-10.json';
import nov from './__fixtures__/chesscom-2025-11.json';
import dec from './__fixtures__/chesscom-2025-12.json';
import ndjson from './__fixtures__/lichess-games.ndjson?raw';
import { fakeFetch, instantSleep, jsonResponse } from './__fixtures__/fakeFetch';
import { ChessComSource } from './chesscom';
import { LichessSource } from './lichess';
import { buildOpeningData, createOpeningLookup } from './openings';
import { syncSite } from './sync';

const openings = createOpeningLookup(
  buildOpeningData([{ eco: 'C60', name: 'Ruy Lopez', moves: '1. e4 e5 2. Nf3 Nc6 3. Bb5' }]),
);

/** In-memory site: serves whatever games it holds, filtered like the real APIs. */
class FakeSource implements GameSource {
  readonly site = 'lichess' as const;
  games: Game[] = [];
  calls: { username: string; since?: number }[] = [];
  failWith?: Error;

  async fetchGames(username: string, opts: FetchOptions = {}): Promise<Game[]> {
    this.calls.push({ username, since: opts.since });
    if (this.failWith) throw this.failWith;
    // Inclusive on purpose: syncSite must not double-count the boundary game.
    const out = this.games.filter((g) => opts.since === undefined || g.playedAt >= opts.since);
    out.forEach((g) => opts.onGame?.(g));
    return out;
  }
}

let db: ChessTrainerDB;
let repo: DexieGameRepository;
let source: FakeSource;

beforeEach(() => {
  db = createDatabase(`test-${crypto.randomUUID()}`);
  repo = new DexieGameRepository(db);
  source = new FakeSource();
});

afterEach(async () => {
  await db.delete();
});

const ruy = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'];

describe('syncSite', () => {
  it('imports, tags openings, and records sync state', async () => {
    source.games = [makeGame({ playedAt: 2000, sanMoves: ruy }), makeGame({ playedAt: 1000, sanMoves: ['d4'] })];
    const progress: SyncProgress[] = [];
    const result = await syncSite({
      source,
      repo,
      openings,
      username: ' TestUser ',
      onProgress: (p) => progress.push(p),
      now: () => 5000,
    });

    expect(result).toEqual({ site: 'lichess', newGames: 2 });
    expect(source.calls).toEqual([{ username: 'testuser', since: undefined }]);
    expect(await repo.getSyncState('lichess', 'testuser')).toEqual({
      site: 'lichess',
      username: 'testuser',
      lastGameAt: 2000,
      lastSyncAt: 5000,
    });
    const [tagged, untagged] = await repo.listGames();
    expect(tagged).toMatchObject({ eco: 'C60', openingName: 'Ruy Lopez', openingPly: 5 });
    expect(untagged?.eco).toBeUndefined();
    expect(progress[0]).toEqual({ site: 'lichess', imported: 0, done: false });
    expect(progress.at(-1)).toEqual({ site: 'lichess', imported: 2, done: true });
    expect(progress.filter((p) => !p.done).map((p) => p.imported)).toEqual([0, 1, 2]);
  });

  it('is incremental: fetches since the newest game, excluding it', async () => {
    source.games = [makeGame({ playedAt: 2000 })];
    await syncSite({ source, repo, username: 'u', now: () => 1 });

    const again = await syncSite({ source, repo, username: 'U', now: () => 2 });
    expect(source.calls[1]).toEqual({ username: 'u', since: 2000 });
    expect(again.newGames).toBe(0);
    expect(await repo.getSyncState('lichess', 'u')).toMatchObject({ lastGameAt: 2000, lastSyncAt: 2 });

    source.games.push(makeGame({ playedAt: 3000 }));
    const third = await syncSite({ source, repo, username: 'u', now: () => 3 });
    expect(third.newGames).toBe(1);
    expect(source.calls[2]?.since).toBe(2000);
    expect((await repo.getSyncState('lichess', 'u'))?.lastGameAt).toBe(3000);
    expect(await repo.countGames()).toBe(2);
  });

  it('records lastSyncAt even when the account has no games', async () => {
    await syncSite({ source, repo, username: 'u', now: () => 7 });
    expect(await repo.getSyncState('lichess', 'u')).toEqual({ site: 'lichess', username: 'u', lastSyncAt: 7 });
  });

  it('propagates errors readably and leaves sync state untouched', async () => {
    await repo.setSyncState({ site: 'lichess', username: 'u', lastGameAt: 10, lastSyncAt: 11 });
    source.failWith = new Error('user "u" not found.');
    const progress: SyncProgress[] = [];
    await expect(syncSite({ source, repo, username: 'u', onProgress: (p) => progress.push(p) })).rejects.toThrow(
      'Lichess: user "u" not found.',
    );
    expect(progress.at(-1)).toEqual({ site: 'lichess', imported: 0, done: true, error: 'Lichess: user "u" not found.' });
    expect(await repo.getSyncState('lichess', 'u')).toMatchObject({ lastGameAt: 10, lastSyncAt: 11 });
  });

  it('rethrows aborts as AbortError', async () => {
    source.failWith = new DOMException('Aborted', 'AbortError');
    await expect(syncSite({ source, repo, username: 'u' })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects an empty username', async () => {
    await expect(syncSite({ source, repo, username: '  ' })).rejects.toThrow('Lichess: username is empty.');
    expect(source.calls).toHaveLength(0);
  });
});

describe('syncSite logging', () => {
  let sink: MemorySink;
  beforeEach(() => {
    resetLogging(); // drop entries buffered by earlier tests
    sink = new MemorySink();
    configureLogging({ sinks: [sink] });
  });
  afterEach(() => resetLogging());

  const byEvent = (event: string) => sink.snapshot().filter((e) => e.event === event);
  const infoEvents = () =>
    sink
      .snapshot()
      .filter((e) => e.level === 'info')
      .map((e) => e.event);

  it('logs the key steps of a Lichess fixture sync', async () => {
    const fake = fakeFetch({ 'https://lichess.org/api/games/user/testuser': () => new Response(ndjson) });
    const result = await syncSite({ source: new LichessSource(fake.fetch), repo, openings, username: 'TestUser' });

    expect(infoEvents()).toEqual(['sync.site_started', 'lichess.fetch_started', 'lichess.fetch_done', 'sync.site_done']);
    expect(byEvent('sync.site_started')[0]?.data).toEqual({ site: 'lichess', username: 'testuser', since: null });
    expect(byEvent('sync.site_done')[0]?.data).toEqual({
      site: 'lichess',
      newGames: result.newGames,
      lastGameAt: expect.any(Number),
      ms: expect.any(Number),
    });
    expect(byEvent('storage.upsert')[0]).toMatchObject({
      level: 'debug',
      scope: 'storage',
      data: { count: result.newGames, new: result.newGames },
    });
    expect(byEvent('http.response')[0]?.data).toMatchObject({ site: 'lichess', status: 200, attempt: 1 });
  });

  it('logs the key steps of a Chess.com fixture sync', async () => {
    const base = 'https://api.chess.com/pub/player/testuser/games';
    const fake = fakeFetch({
      [`${base}/archives`]: () => jsonResponse(archives),
      [`${base}/2025/10`]: () => jsonResponse(oct),
      [`${base}/2025/11`]: () => jsonResponse(nov),
      [`${base}/2025/12`]: () => jsonResponse(dec),
    });
    await syncSite({ source: new ChessComSource(fake.fetch), repo, openings, username: 'TestUser' });

    expect(infoEvents()).toEqual([
      'sync.site_started',
      'chesscom.archives_loaded',
      'chesscom.month_done',
      'chesscom.month_done',
      'chesscom.month_done',
      'chesscom.fetch_done',
      'sync.site_done',
    ]);
    expect(byEvent('sync.site_done')[0]?.data).toMatchObject({ site: 'chesscom', newGames: 5 });
    expect(byEvent('http.request')).toHaveLength(4);
  });

  it('logs sync.site_failed with the step-named error when Chess.com stays unreachable', async () => {
    const src = new ChessComSource(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      { sleep: instantSleep().sleep, isOnline: () => true },
    );
    await expect(syncSite({ source: src, repo, username: 'lcrist0' })).rejects.toThrow(
      'Chess.com: could not load the archive list for lcrist0 (blocked by the browser or offline) after 3 attempts.',
    );
    expect(byEvent('http.retry')).toHaveLength(2);
    expect(byEvent('http.failed')[0]?.data).toMatchObject({ hint: 'cors_or_network', attempts: 3 });
    const [failed] = byEvent('sync.site_failed');
    expect(failed).toMatchObject({
      level: 'error',
      scope: 'sync',
      message: 'Chess.com: could not load the archive list for lcrist0 (blocked by the browser or offline) after 3 attempts.',
      data: { site: 'chesscom', imported: 0 },
      error: { name: 'ImportError', cause: { name: 'TypeError', message: 'Failed to fetch' } },
    });
  });

  it('logs a cancelled sync as info, not as a failure', async () => {
    source.failWith = new DOMException('Aborted', 'AbortError');
    await expect(syncSite({ source, repo, username: 'u' })).rejects.toMatchObject({ name: 'AbortError' });
    expect(byEvent('sync.site_cancelled')).toHaveLength(1);
    expect(byEvent('sync.site_failed')).toHaveLength(0);
  });
});
