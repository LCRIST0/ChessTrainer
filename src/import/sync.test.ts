import type { FetchOptions, GameSource, SyncProgress } from '@/core/contracts';
import type { Game } from '@/core/types';
import { createDatabase, type ChessTrainerDB } from '@/storage/db';
import { DexieGameRepository } from '@/storage/gameRepository';
import { makeGame } from '@/storage/__fixtures__/games';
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
