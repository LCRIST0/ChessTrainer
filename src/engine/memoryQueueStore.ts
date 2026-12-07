import type { QueueStore } from '@/core/contracts';
import type { QueueEntry } from '@/core/types';

/** Non-persistent QueueStore for tests and for running without IndexedDB. */
export class MemoryQueueStore implements QueueStore {
  private readonly entries = new Map<string, QueueEntry>();

  async put(entries: QueueEntry[]): Promise<void> {
    for (const e of entries) this.entries.set(e.gameId, { ...e });
  }

  async get(gameId: string): Promise<QueueEntry | undefined> {
    const e = this.entries.get(gameId);
    return e ? { ...e } : undefined;
  }

  async listByStatus(status: QueueEntry['status']): Promise<QueueEntry[]> {
    // Array.prototype.sort is stable, so equal timestamps keep insertion order.
    return [...this.entries.values()]
      .filter((e) => e.status === status)
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt)
      .map((e) => ({ ...e }));
  }

  async remove(gameId: string): Promise<void> {
    this.entries.delete(gameId);
  }
}
