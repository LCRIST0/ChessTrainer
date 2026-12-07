import type { QueueStore } from '@/core/contracts';
import type { QueueEntry } from '@/core/types';
import type { ChessTrainerDB } from './db';
import { guarded } from './logging';

export class DexieQueueStore implements QueueStore {
  constructor(private readonly db: ChessTrainerDB) {}

  async put(entries: QueueEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await guarded('storage.queue_put_failed', 'Could not save the analysis queue.', { count: entries.length }, () =>
      this.db.queue.bulkPut(entries),
    );
  }

  get(gameId: string): Promise<QueueEntry | undefined> {
    return this.db.queue.get(gameId);
  }

  listByStatus(status: QueueEntry['status']): Promise<QueueEntry[]> {
    return this.db.queue.where('status').equals(status).sortBy('enqueuedAt');
  }

  async remove(gameId: string): Promise<void> {
    await guarded('storage.queue_remove_failed', 'Could not update the analysis queue.', { gameId }, () =>
      this.db.queue.delete(gameId),
    );
  }
}
