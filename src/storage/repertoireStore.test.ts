import Dexie from 'dexie';
import type { Repertoire, RepertoireEdge, ReviewLog, TrainingCard, UncoveredReply } from '@/core/types';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { SCHEMA_V1, createDatabase, type ChessTrainerDB } from './db';
import { DexieExplorerCache } from './explorerCache';
import { DexieGameRepository } from './gameRepository';
import { DexieRepertoireStore } from './repertoireStore';
import { makeGame } from './__fixtures__/games';

let db: ChessTrainerDB;
let store: DexieRepertoireStore;
let sink: MemorySink;

beforeEach(() => {
  resetLogging();
  sink = new MemorySink();
  configureLogging({ sinks: [sink] });
  db = createDatabase(`test-${crypto.randomUUID()}`);
  store = new DexieRepertoireStore(db);
});

afterEach(async () => {
  await db.delete();
  resetLogging();
});

function rep(id: string, overrides: Partial<Repertoire> = {}): Repertoire {
  return { id, name: id, color: 'white', startSan: ['e4'], source: 'catalog', createdAt: 1, updatedAt: 1, ...overrides };
}

function edge(repertoireId: string, fromEpd: string, uci: string, ply = 1): RepertoireEdge {
  return {
    id: `${repertoireId}:${fromEpd}:${uci}`,
    repertoireId,
    fromEpd,
    fromFen: `${fromEpd} 0 1`,
    toEpd: `${fromEpd}>${uci}`,
    san: uci,
    uci,
    ply,
    side: 'user',
    origin: 'manual',
  };
}

function card(repertoireId: string, fromEpd: string, due: number): TrainingCard {
  return {
    id: `${repertoireId}:${fromEpd}`,
    repertoireId,
    fromEpd,
    fromFen: `${fromEpd} 0 1`,
    lineSan: ['e4'],
    expectedSan: 'Nf3',
    expectedUci: 'g1f3',
    fsrs: { due, stability: 0, difficulty: 0, elapsedDays: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, state: 0 },
  };
}

function review(cardId: string, at: number): ReviewLog {
  return { cardId, at, grade: 'good', playedSan: 'Nf3', correct: true, source: 'drill' };
}

function uncovered(repertoireId: string, san: string, count: number, seenAt = 1): UncoveredReply {
  return { id: `${repertoireId}:p:${san}`, repertoireId, fromEpd: 'p', fromFen: 'p 0 1', san, ply: 2, gameId: 'g', seenAt, count };
}

describe('DexieRepertoireStore', () => {
  it('saves, lists (most recently changed first) and gets repertoires', async () => {
    await store.saveRepertoire(rep('a', { updatedAt: 10 }));
    await store.saveRepertoire(rep('b', { updatedAt: 20 }));
    await store.saveRepertoire(rep('a', { updatedAt: 30, name: 'renamed' }));
    expect((await store.listRepertoires()).map((r) => r.id)).toEqual(['a', 'b']);
    expect((await store.getRepertoire('a'))?.name).toBe('renamed');
    expect(await store.getRepertoire('zzz')).toBeUndefined();
  });

  it('stores edges per repertoire, ordered by ply, and deletes by id', async () => {
    await store.putEdges([edge('a', 'p2', 'g1f3', 3), edge('a', 'p1', 'e2e4', 1), edge('b', 'p1', 'd2d4', 1)]);
    expect((await store.listEdges('a')).map((e) => e.uci)).toEqual(['e2e4', 'g1f3']);
    await store.deleteEdges([edge('a', 'p1', 'e2e4').id]);
    expect((await store.listEdges('a')).map((e) => e.uci)).toEqual(['g1f3']);
    expect(await db.edges.where('[repertoireId+fromEpd]').equals(['a', 'p2']).count()).toBe(1);
    await store.putEdges([]);
    await store.deleteEdges([]);
  });

  it('lists cards by repertoire and by due time (inclusive), earliest first', async () => {
    await store.putCards([card('a', 'p1', 300), card('a', 'p2', 100), card('b', 'p1', 200)]);
    expect((await store.listCards()).map((c) => c.id)).toEqual(['a:p2', 'b:p1', 'a:p1']);
    expect((await store.listCards({ repertoireId: 'a' })).map((c) => c.id)).toEqual(['a:p2', 'a:p1']);
    expect((await store.listCards({ dueBefore: 200 })).map((c) => c.id)).toEqual(['a:p2', 'b:p1']);
    expect((await store.listCards({ repertoireId: 'b', dueBefore: 150 })).map((c) => c.id)).toEqual([]);
    await store.deleteCards(['a:p2']);
    expect((await store.listCards({ repertoireId: 'a' })).map((c) => c.id)).toEqual(['a:p1']);
  });

  it('appends review logs with generated ids and filters by card and time', async () => {
    await store.addReviewLog(review('a:p1', 20));
    await store.addReviewLog({ ...review('a:p1', 10), id: 999 });
    await store.addReviewLog(review('b:p1', 30));
    const all = await store.listReviewLogs();
    expect(all.map((l) => l.at)).toEqual([10, 20, 30]);
    expect(all.every((l) => typeof l.id === 'number' && l.id !== 999)).toBe(true);
    expect((await store.listReviewLogs({ cardId: 'a:p1' })).map((l) => l.at)).toEqual([10, 20]);
    expect((await store.listReviewLogs({ cardId: 'a:p1', since: 15 })).map((l) => l.at)).toEqual([20]);
    expect((await store.listReviewLogs({ since: 20 })).map((l) => l.at)).toEqual([20, 30]);
  });

  it('stores uncovered replies, most frequent first', async () => {
    await store.putUncovered([uncovered('a', 'c5', 1, 5), uncovered('a', 'e5', 3), uncovered('a', 'd5', 1, 9), uncovered('b', 'c6', 2)]);
    expect((await store.listUncovered('a')).map((u) => u.san)).toEqual(['e5', 'd5', 'c5']);
    expect(await store.listUncovered()).toHaveLength(4);
    await store.deleteUncovered(['a:p:e5']);
    expect((await store.listUncovered('a')).map((u) => u.san)).toEqual(['d5', 'c5']);
  });

  it('deleting a repertoire removes its edges, cards, review logs and uncovered replies only', async () => {
    await store.saveRepertoire(rep('a'));
    await store.saveRepertoire(rep('ab')); // shares a prefix: must survive
    await store.putEdges([edge('a', 'p1', 'e2e4'), edge('ab', 'p1', 'e2e4')]);
    await store.putCards([card('a', 'p1', 1), card('ab', 'p1', 1)]);
    await store.addReviewLog(review('a:p1', 1));
    await store.addReviewLog(review('a:gone', 2)); // its card was deleted earlier
    await store.addReviewLog(review('ab:p1', 3));
    await store.putUncovered([uncovered('a', 'c5', 1), uncovered('ab', 'c5', 1)]);

    await store.deleteRepertoire('a');

    expect((await store.listRepertoires()).map((r) => r.id)).toEqual(['ab']);
    expect(await db.edges.count()).toBe(1);
    expect((await store.listCards()).map((c) => c.id)).toEqual(['ab:p1']);
    expect((await store.listReviewLogs()).map((l) => l.cardId)).toEqual(['ab:p1']);
    expect((await store.listUncovered()).map((u) => u.repertoireId)).toEqual(['ab']);
    expect(sink.snapshot().find((e) => e.event === 'storage.repertoire_deleted')?.data).toMatchObject({
      repertoireId: 'a',
      edges: 1,
      cards: 1,
      logs: 2,
      uncovered: 1,
    });
  });

  it('logs and rethrows a failed write', async () => {
    db.close();
    await expect(store.saveRepertoire(rep('a'))).rejects.toThrow();
    expect(sink.snapshot().map((e) => `${e.level}:${e.event}`)).toContain('error:storage.repertoire_save_failed');
  });
});

describe('DexieExplorerCache', () => {
  it('round-trips entries by key', async () => {
    const cache = new DexieExplorerCache(db);
    const entry = { key: 'fen|1200,1400|blitz', fetchedAt: 5, totalGames: 3, moves: [] };
    await cache.put(entry);
    expect(await cache.get(entry.key)).toEqual(entry);
    expect(await cache.get('other')).toBeUndefined();
  });
});

describe('schema upgrade', () => {
  it('opens a version 1 database as version 2 and keeps its games', async () => {
    const name = `upgrade-${crypto.randomUUID()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores(SCHEMA_V1);
    const game = makeGame({ playedAt: 123 });
    await v1.table('games').put(game);
    await v1.table('sync').put({ site: 'lichess', username: 'u', lastGameAt: 1 });
    v1.close();

    const upgraded = createDatabase(name);
    try {
      expect(await new DexieGameRepository(upgraded).getGame(game.id)).toEqual(game);
      expect(await upgraded.sync.count()).toBe(1);
      expect(upgraded.verno).toBe(2);
      const reps = new DexieRepertoireStore(upgraded);
      await reps.saveRepertoire(rep('new'));
      expect(await reps.listRepertoires()).toHaveLength(1);
    } finally {
      await upgraded.delete();
    }
  });
});
