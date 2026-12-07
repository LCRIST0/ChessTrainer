import type { QueueEntry } from '@/core/types';
import { createDatabase, type ChessTrainerDB } from './db';
import { DexieQueueStore } from './queueStore';

let db: ChessTrainerDB;
let store: DexieQueueStore;

beforeEach(() => {
  db = createDatabase(`test-${crypto.randomUUID()}`);
  store = new DexieQueueStore(db);
});

afterEach(async () => {
  await db.delete();
});

const entry = (gameId: string, status: QueueEntry['status'], enqueuedAt: number): QueueEntry => ({
  gameId,
  status,
  enqueuedAt,
  updatedAt: enqueuedAt,
});

describe('DexieQueueStore', () => {
  it('lists by status, oldest enqueuedAt first', async () => {
    await store.put([
      entry('c', 'pending', 30),
      entry('a', 'pending', 10),
      entry('x', 'done', 5),
      entry('b', 'pending', 20),
    ]);
    expect((await store.listByStatus('pending')).map((e) => e.gameId)).toEqual(['a', 'b', 'c']);
    expect((await store.listByStatus('done')).map((e) => e.gameId)).toEqual(['x']);
    expect(await store.listByStatus('error')).toEqual([]);
  });

  it('updates in place, gets and removes', async () => {
    await store.put([entry('a', 'pending', 10)]);
    await store.put([{ ...entry('a', 'error', 10), updatedAt: 99, error: 'boom' }]);
    expect(await store.get('a')).toEqual({ gameId: 'a', status: 'error', enqueuedAt: 10, updatedAt: 99, error: 'boom' });
    expect(await store.listByStatus('pending')).toEqual([]);
    await store.remove('a');
    expect(await store.get('a')).toBeUndefined();
    await store.put([]);
  });
});
