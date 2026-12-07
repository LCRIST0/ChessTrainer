import type { QueueStore } from '@/core/contracts';
import type { QueueEntry } from '@/core/types';
import type { ChessTrainerDB } from './db';

export class DexieQueueStore implements QueueStore {
  constructor(private readonly db: ChessTrainerDB) {}

  async put(entries: QueueEntry[]): Promise<void> {
    if (entries.length > 0) await this.db.queue.bulkPut(entries);
  }

  get(gameId: string): Promise<QueueEntry | undefined> {
    return this.db.queue.get(gameId);
  }

  listByStatus(status: QueueEntry['status']): Promise<QueueEntry[]> {
    return this.db.queue.where('status').equals(status).sortBy('enqueuedAt');
  }

  async remove(gameId: string): Promise<void> {
    await this.db.queue.delete(gameId);
  }
}
