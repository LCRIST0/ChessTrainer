import Dexie, { type Table } from 'dexie';
import type { Game, GameAnalysis, QueueEntry, SyncState } from '@/core/types';

export const DEFAULT_DB_NAME = 'chesstrainer';

export class ChessTrainerDB extends Dexie {
  games!: Table<Game, string>;
  analyses!: Table<GameAnalysis, string>;
  queue!: Table<QueueEntry, string>;
  sync!: Table<SyncState, [string, string]>;

  constructor(name: string = DEFAULT_DB_NAME) {
    super(name);
    // Only indexed fields are listed; Dexie stores the full objects.
    this.version(1).stores({
      games: 'id, playedAt, site, timeClass, [site+playedAt]',
      analyses: 'gameId',
      queue: 'gameId, status, enqueuedAt',
      sync: '[site+username]',
    });
  }
}

/** Tests pass a unique name to get an isolated database. */
export function createDatabase(name: string = DEFAULT_DB_NAME): ChessTrainerDB {
  return new ChessTrainerDB(name);
}
