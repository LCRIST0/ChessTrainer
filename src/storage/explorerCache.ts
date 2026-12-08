import type { ExplorerCache, ExplorerCacheEntry } from '@/import/explorer';
import type { ChessTrainerDB } from './db';

/** Opening explorer answers, keyed by position + rating groups + speeds. */
export class DexieExplorerCache implements ExplorerCache {
  constructor(private readonly db: ChessTrainerDB) {}

  get(key: string): Promise<ExplorerCacheEntry | undefined> {
    return this.db.explorerCache.get(key);
  }

  async put(entry: ExplorerCacheEntry): Promise<void> {
    await this.db.explorerCache.put(entry);
  }
}
