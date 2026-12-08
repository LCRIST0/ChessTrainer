// Composes the modules into AppServices. Depends only on contracts, so it can be
// tested with fakes; concrete modules are plugged in by createBrowserServices.

import type {
  AnalysisQueue,
  AppServices,
  GameRepository,
  GameSource,
  LogReader,
  StatsService,
  OpeningCatalog,
  ExplorerClient,
  RepertoireStore,
  RepertoireDiscovery,
  RepertoireBuilder,
  TrainingService,
  GuideLibrary,
  MoveJudge,
  PracticeService,
  SyncProgress,
  SyncResult,
  Usernames,
} from '@/core/contracts';
import type { Site } from '@/core/types';
import { getLogger } from '@/log';

const log = getLogger('sync');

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
  logs: LogReader;
  stats: StatsService;
  catalog: OpeningCatalog;
  explorer: ExplorerClient;
  repertoires: RepertoireStore;
  discovery: RepertoireDiscovery;
  builder: RepertoireBuilder;
  training: TrainingService;
  guides: GuideLibrary;
  judge: MoveJudge;
  practice: PracticeService;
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

export function createAppServices(deps: AppDeps): { services: AppServices; resumeQueue: () => Promise<void> } {
  const now = deps.now ?? Date.now;

  // Games that need (re)analysis: in the window and without per-move evals.
  // Also drops queued games that are no longer in the window.
  async function idsNeedingAnalysis(): Promise<string[]> {
    const window = await deps.repo.getAnalyzedWindow(now());
    await deps.queue.retainOnly(window.map((g) => g.id));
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
    const done = log.time('sync.finished', 'Sync finished');
    log.info('sync.started', `Sync started for ${jobs.map((j) => j.site).join(' and ') || 'no site'}`, {
      sites: jobs.map((j) => ({ site: j.site, username: j.username })),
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
        // syncSite already logged sync.site_failed with the full error.
        const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        errors.push({ site, message });
        onProgress?.({ site, imported: 0, done: true, error: message });
      }
    });

    const pruned = await deps.repo.pruneOutsideWindow(now());
    const pending = await idsNeedingAnalysis();
    if (pending.length > 0) {
      await deps.queue.enqueue(pending);
      deps.queue.start();
    }
    done({ newGames, errors: errors.length, pruned, enqueued: pending.length });

    return { newGames, errors };
  }

  /** Startup: forget queued games outside the current window, then resume. */
  async function resumeQueue(): Promise<void> {
    const window = await deps.repo.getAnalyzedWindow(now());
    await deps.queue.retainOnly(window.map((g) => g.id));
    deps.queue.start();
  }

  return { services: {
      repo: deps.repo,
      queue: deps.queue,
      logs: deps.logs,
      stats: deps.stats,
      catalog: deps.catalog,
      explorer: deps.explorer,
      repertoires: deps.repertoires,
      discovery: deps.discovery,
      builder: deps.builder,
      training: deps.training,
      guides: deps.guides,
      judge: deps.judge,
      practice: deps.practice,
      sync,
    }, resumeQueue };
}
