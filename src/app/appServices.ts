// Composes the modules into AppServices. Depends only on contracts, so it can be
// tested with fakes; concrete modules are plugged in by createBrowserServices.

import type {
  AnalysisQueue,
  AppServices,
  GameRepository,
  GameSource,
  SyncProgress,
  SyncResult,
  Usernames,
} from '@/core/contracts';
import type { Site } from '@/core/types';

export interface SiteSyncArgs {
  source: GameSource;
  repo: GameRepository;
  username: string;
  signal?: AbortSignal;
  onProgress?: (p: SyncProgress) => void;
}

export interface AppDeps {
  repo: GameRepository;
  queue: AnalysisQueue;
  sources: Partial<Record<Site, GameSource>>;
  syncSite: (args: SiteSyncArgs) => Promise<{ site: Site; newGames: number }>;
  now?: () => number;
}

const SITES: Site[] = ['lichess', 'chesscom'];

function usernameFor(usernames: Usernames, site: Site): string | undefined {
  const raw = site === 'lichess' ? usernames.lichess : usernames.chesscom;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function createAppServices(deps: AppDeps): AppServices {
  const now = deps.now ?? Date.now;

  // Games that need (re)analysis: in the window and without per-move evals.
  async function idsNeedingAnalysis(): Promise<string[]> {
    const window = await deps.repo.getAnalyzedWindow(now());
    const ids: string[] = [];
    for (const game of window) {
      const analysis = await deps.repo.getAnalysis(game.id);
      if (!analysis?.moves) ids.push(game.id);
    }
    return ids; // newest first, so recent games are analyzed first
  }

  async function sync(usernames: Usernames, onProgress?: (p: SyncProgress) => void): Promise<SyncResult> {
    const jobs = SITES.flatMap((site) => {
      const username = usernameFor(usernames, site);
      const source = deps.sources[site];
      return username && source ? [{ site, username, source }] : [];
    });

    // Sites are independent hosts, so they sync in parallel; one failing site
    // must not block the other.
    const settled = await Promise.allSettled(
      jobs.map((job) =>
        deps.syncSite({ source: job.source, repo: deps.repo, username: job.username, onProgress }),
      ),
    );

    let newGames = 0;
    const errors: SyncResult['errors'] = [];
    settled.forEach((outcome, i) => {
      const site = jobs[i]!.site;
      if (outcome.status === 'fulfilled') {
        newGames += outcome.value.newGames;
      } else {
        const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        errors.push({ site, message });
        onProgress?.({ site, imported: 0, done: true, error: message });
      }
    });

    await deps.repo.pruneOutsideWindow(now());
    const pending = await idsNeedingAnalysis();
    if (pending.length > 0) {
      await deps.queue.enqueue(pending);
      deps.queue.start();
    }

    return { newGames, errors };
  }

  return { repo: deps.repo, queue: deps.queue, sync };
}
