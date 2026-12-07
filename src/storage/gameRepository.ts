import Dexie, { type Collection } from 'dexie';
import { DAY_MS, WINDOW_CAP, WINDOW_DAYS } from '@/core/constants';
import type { GameFilter, GameRepository } from '@/core/contracts';
import { currentRatingsFrom, isEligible, type CurrentRatings } from '@/core/rules';
import type { Game, GameAnalysis, GameSummary, Site, SyncState } from '@/core/types';
import type { ChessTrainerDB } from './db';
import { guarded, log } from './logging';

export class DexieGameRepository implements GameRepository {
  constructor(private readonly db: ChessTrainerDB) {}

  async upsertGames(games: Game[]): Promise<number> {
    if (games.length === 0) return 0;
    const fresh = await guarded('storage.upsert_failed', 'Could not save games.', { count: games.length }, () =>
      this.db.transaction('rw', this.db.games, async () => {
        const existing = await this.db.games.bulkGet(games.map((g) => g.id));
        // Count distinct new ids so a batch with duplicates is not over-counted.
        const ids = new Set(games.filter((_, i) => existing[i] === undefined).map((g) => g.id));
        await this.db.games.bulkPut(games);
        return ids.size;
      }),
    );
    log.debug('storage.upsert', `Saved ${games.length} games (${fresh} new).`, { count: games.length, new: fresh });
    return fresh;
  }

  getGame(id: string): Promise<Game | undefined> {
    return this.db.games.get(id);
  }

  listGames(filter: GameFilter = {}): Promise<Game[]> {
    return this.query(filter).toArray();
  }

  countGames(filter: GameFilter = {}): Promise<number> {
    return this.query(filter).count();
  }

  async getAnalyzedWindow(now: number = Date.now()): Promise<Game[]> {
    return (await this.windowCollection(now)).toArray();
  }

  /**
   * The player's latest rating per site and time control. Only the newest game
   * of each site is scanned until every time class present has a rating.
   */
  async currentRatings(): Promise<CurrentRatings> {
    const latest: Game[] = [];
    for (const site of ['lichess', 'chesscom'] as const) {
      const seen = new Set<string>();
      await this.db.games
        .where('[site+playedAt]')
        .between([site, Dexie.minKey], [site, Dexie.maxKey], true, true)
        .reverse()
        .until(() => seen.size === TIME_CLASS_COUNT)
        .each((g) => {
          if (g.playerRating !== undefined && !seen.has(g.timeClass)) {
            seen.add(g.timeClass);
            latest.push(g);
          }
        });
    }
    return currentRatingsFrom(latest);
  }

  /** Eligible games (see core/rules) from the last WINDOW_DAYS, newest first, at most WINDOW_CAP. */
  private async windowCollection(now: number) {
    const current = await this.currentRatings();
    return this.db.games
      .where('playedAt')
      .aboveOrEqual(windowStart(now))
      .reverse()
      .filter((g) => isEligible(g, now, current))
      .limit(WINDOW_CAP);
  }

  async saveAnalysis(analysis: GameAnalysis): Promise<void> {
    await guarded('storage.save_analysis_failed', 'Could not save a game analysis.', { gameId: analysis.gameId }, () =>
      this.db.analyses.put(analysis),
    );
  }

  getAnalysis(gameId: string): Promise<GameAnalysis | undefined> {
    return this.db.analyses.get(gameId);
  }

  async listSummaries(gameIds?: string[]): Promise<GameSummary[]> {
    const rows = gameIds
      ? await this.db.analyses.bulkGet(gameIds)
      : await this.db.analyses.toArray();
    return rows.filter((a): a is GameAnalysis => a !== undefined).map((a) => a.summary);
  }

  async pruneOutsideWindow(now: number = Date.now()): Promise<number> {
    const count = await guarded('storage.prune_failed', 'Could not trim old analyses.', {}, () => this.prune(now));
    if (count > 0) log.info('storage.pruned', `Dropped move details of ${count} old analyses.`, { count });
    return count;
  }

  private prune(now: number): Promise<number> {
    return this.db.transaction('rw', this.db.games, this.db.analyses, async () => {
      const inWindow = new Set(await (await this.windowCollection(now)).primaryKeys());
      const stale = await this.db.analyses
        .filter((a) => a.moves !== undefined && !inWindow.has(a.gameId))
        .toArray();
      if (stale.length === 0) return 0;
      await this.db.analyses.bulkPut(stale.map(({ moves: _moves, ...rest }) => rest));
      return stale.length;
    });
  }

  getSyncState(site: Site, username: string): Promise<SyncState | undefined> {
    return this.db.sync.get([site, username]);
  }

  async setSyncState(state: SyncState): Promise<void> {
    await guarded('storage.sync_state_failed', 'Could not save sync progress.', { site: state.site }, () =>
      this.db.sync.put(state),
    );
  }

  /** Newest first; picks the narrowest index for the filter. */
  private query(filter: GameFilter): Collection<Game, string> {
    const { site, timeClass, since, limit } = filter;
    let col: Collection<Game, string>;
    if (site) {
      col = this.db.games
        .where('[site+playedAt]')
        .between([site, since ?? Dexie.minKey], [site, Dexie.maxKey], true, true)
        .reverse();
    } else if (since !== undefined) {
      col = this.db.games.where('playedAt').aboveOrEqual(since).reverse();
    } else {
      col = this.db.games.orderBy('playedAt').reverse();
    }
    if (timeClass) col = col.filter((g) => g.timeClass === timeClass);
    if (limit !== undefined) col = col.limit(limit);
    return col;
  }
}

const TIME_CLASS_COUNT = 5; // bullet, blitz, rapid, classical, correspondence

function windowStart(now: number): number {
  return now - WINDOW_DAYS * DAY_MS;
}
