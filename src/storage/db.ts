import Dexie, { type Table } from 'dexie';
import type {
  Game,
  GameAnalysis,
  QueueEntry,
  Repertoire,
  RepertoireEdge,
  ReviewLog,
  SyncState,
  TrainingCard,
  UncoveredReply,
} from '@/core/types';
import type { ExplorerCacheEntry } from '@/import/explorer';

export const DEFAULT_DB_NAME = 'chesstrainer';

/** Version 1's stores. Exported so tests can open a database as version 1 left it. */
export const SCHEMA_V1 = {
  games: 'id, playedAt, site, timeClass, [site+playedAt]',
  analyses: 'gameId',
  queue: 'gameId, status, enqueuedAt',
  sync: '[site+username]',
} as const;

/** Opening trainer stores, added in version 2. */
export const SCHEMA_V2 = {
  repertoires: 'id',
  edges: 'id, repertoireId, [repertoireId+fromEpd]',
  cards: 'id, repertoireId, fsrs.due',
  reviewLogs: '++id, cardId, at',
  uncovered: 'id, repertoireId',
  explorerCache: 'key',
} as const;

export class ChessTrainerDB extends Dexie {
  games!: Table<Game, string>;
  analyses!: Table<GameAnalysis, string>;
  queue!: Table<QueueEntry, string>;
  sync!: Table<SyncState, [string, string]>;
  repertoires!: Table<Repertoire, string>;
  edges!: Table<RepertoireEdge, string>;
  cards!: Table<TrainingCard, string>;
  reviewLogs!: Table<ReviewLog, number>;
  uncovered!: Table<UncoveredReply, string>;
  explorerCache!: Table<ExplorerCacheEntry, string>;

  constructor(name: string = DEFAULT_DB_NAME) {
    super(name);
    // Only indexed fields are listed; Dexie stores the full objects.
    // Never edit a released version: users have data in it. Add a new one.
    this.version(1).stores(SCHEMA_V1);
    this.version(2).stores(SCHEMA_V2);
  }
}

/** Tests pass a unique name to get an isolated database. */
export function createDatabase(name: string = DEFAULT_DB_NAME): ChessTrainerDB {
  return new ChessTrainerDB(name);
}
