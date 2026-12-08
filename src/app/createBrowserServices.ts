// Builds the real AppServices for the browser: Dexie storage, both game
// sources, Stockfish on this device, and the persistent analysis queue.

import type { AppServices, OpeningLookup } from '@/core/contracts';
import { ChessComSource } from '@/import/chesscom';
import { LichessSource } from '@/import/lichess';
import { loadDefaultOpeningLookup } from '@/import/openings';
import { syncSite } from '@/import/sync';
import { createDatabase } from '@/storage/db';
import { DexieGameRepository } from '@/storage/gameRepository';
import { DexieQueueStore } from '@/storage/queueStore';
import { GameAnalyzer, PersistentAnalysisQueue, classifyPhase, createBrowserEngine } from '@/engine';
import { getLogger, startLogging } from '@/log';
import { createAppServices } from './appServices';
import { backfillSummaries } from './backfill';
import { createStatsService } from '@/stats';
import { createOpeningCatalog } from '@/import/catalog';
import { createExplorerClient } from '@/import/explorer';
import { DexieExplorerCache } from '@/storage/explorerCache';
import { DexieRepertoireStore } from '@/storage/repertoireStore';
import { createDiscovery } from '@/discovery';
import { createRepertoireBuilder, createTrainingService } from '@/trainer';
import { notBuilt } from '@/core/notBuilt';

export function createBrowserServices(): AppServices {
  // Logging first, so everything below can be traced.
  const logging = startLogging();
  const db = createDatabase();
  const repo = new DexieGameRepository(db);

  // The engine starts lazily on the first evaluation, so building it here is cheap.
  const analyzer = new GameAnalyzer(createBrowserEngine(), classifyPhase);
  const queue = new PersistentAnalysisQueue({
    store: new DexieQueueStore(db),
    loadGame: (id) => repo.getGame(id),
    saveAnalysis: (a) => repo.saveAnalysis(a),
    analyzer,
  });

  // The opening table (~470 KB) loads on the first sync, not at startup.
  let openings: Promise<OpeningLookup | undefined> | undefined;
  const getOpenings = () => {
    // The openings module logs load failures itself.
    openings ??= loadDefaultOpeningLookup().catch(() => {
      openings = undefined; // retry on the next sync
      return undefined;
    });
    return openings;
  };

  const catalog = createOpeningCatalog();
  const explorer = createExplorerClient({ cache: new DexieExplorerCache(db) });
  const repertoires = new DexieRepertoireStore(db);
  const training = createTrainingService({ store: repertoires });

  // Each analyzed game is compared with the user's repertoires: moves that left
  // the repertoire make their cards due, uncovered replies become suggestions.
  queue.onGameAnalyzed((analysis) => {
    void repo
      .getGame(analysis.gameId)
      .then((game) => (game ? training.applyGameFeedback(game) : undefined))
      .catch((err: unknown) => {
        getLogger('app').error('trainer.feedback_failed', 'Could not compare a game with the repertoire', { gameId: analysis.gameId }, err);
      });
  });

  const { services, resumeQueue } = createAppServices({
    repo,
    queue,
    logs: logging.reader,
    stats: createStatsService(repo),
    catalog,
    explorer,
    repertoires,
    discovery: createDiscovery({ repo, catalog, openings: loadDefaultOpeningLookup }),
    // Its own engine, so building lines does not wait behind the analysis queue.
    builder: createRepertoireBuilder({ store: repertoires, explorer, engine: createBrowserEngine() }),
    training,
    // Placeholders until the Learn/Practice modules land.
    guides: notBuilt('guides'),
    judge: notBuilt('judge'),
    practice: notBuilt('practice'),
    sources: { lichess: new LichessSource(), chesscom: new ChessComSource() },
    syncSite: async (args) => syncSite({ ...args, openings: await getOpenings() }),
  });

  // Resume games left in the queue by a previous visit, minus any that left the window
  // (for example after the window rules changed).
  // Upgrade analyses saved before phase accuracy existed (no engine needed).
  void backfillSummaries(repo).catch((err: unknown) => {
    getLogger('app').error('app.backfill_failed', 'Could not upgrade stored analyses', undefined, err);
  });
  void resumeQueue().catch((err: unknown) => {
    getLogger('queue').error('queue.resume_failed', 'Could not resume the analysis queue', undefined, err);
  });
  return services;
}
