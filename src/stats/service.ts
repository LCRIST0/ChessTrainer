import type { DashboardStats, GameFilter, GameRepository, StatsFilter, StatsService } from '@/core/contracts';
import { currentRatingsFrom, type CurrentRatings } from '@/core/rules';
import { getLogger } from '@/log';
import { computeDashboard, windowStart } from './dashboard';

// Stats are a read model over storage; there is no dedicated LogScope for them.
const log = getLogger('storage');

/** DexieGameRepository offers this; the contract does not require it. */
interface WithCurrentRatings {
  currentRatings(): Promise<CurrentRatings>;
}

function hasCurrentRatings(repo: GameRepository): repo is GameRepository & WithCurrentRatings {
  return typeof (repo as Partial<WithCurrentRatings>).currentRatings === 'function';
}

export function createStatsService(repo: GameRepository): StatsService {
  return {
    async getDashboard(filter: StatsFilter, now: number = Date.now()): Promise<DashboardStats> {
      const started = performance.now();
      try {
        // Current ratings must come from every pool's newest game, not just the
        // filtered ones; without the repo helper that means loading everything.
        const ratingsFromRepo = hasCurrentRatings(repo);
        const games = await repo.listGames(ratingsFromRepo ? narrow(filter, now) : undefined);
        const currentRatings = ratingsFromRepo ? await repo.currentRatings() : currentRatingsFrom(games);
        const summaries = await repo.listSummaries(games.map((g) => g.id));
        const stats = computeDashboard({ games, summaries, filter, now, currentRatings });
        log.debug('stats.computed', `Dashboard computed from ${stats.games} games.`, {
          range: filter.range,
          site: filter.site,
          timeClass: filter.timeClass,
          games: stats.games,
          analyzedGames: stats.analyzedGames,
          ms: Math.round(performance.now() - started),
        });
        return stats;
      } catch (err) {
        log.error('stats.failed', 'Could not compute the dashboard statistics.', { range: filter.range }, err);
        throw err;
      }
    },
  };
}

/** Pushes what the index can serve down to storage; computeDashboard still applies every rule. */
function narrow(filter: StatsFilter, now: number): GameFilter {
  const f: GameFilter = {};
  if (filter.site) f.site = filter.site;
  if (filter.timeClass) f.timeClass = filter.timeClass;
  if (filter.range === 'last90') f.since = windowStart(now);
  return f;
}
