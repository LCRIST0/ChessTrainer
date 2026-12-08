import { DAY_MS, WINDOW_CAP, WINDOW_DAYS } from '@/core/constants';
import { currentRatingsFrom, isEligible } from '@/core/rules';
import type {
  AnalysisQueue,
  AppServices,
  GameFilter,
  StatsService,
  GameRepository,
  QueueProgress,
  SyncProgress,
  SyncResult,
  Usernames,
} from '@/core/contracts';
import type { Game, GameAnalysis, GameSummary, OpeningGuide, QueueEntry, Site, SyncState } from '@/core/types';
import { GAME_FIXTURES, type GameFixture } from './fixtures';
import { DEMO_GAMES } from './demoGames';
import { computeDashboard } from './mockStats';
import { buildAnalysis, buildGame } from './buildFixtures';
import { configureLogging, getLogger, sessionId } from '@/log';
import { MockLogStore } from './mockLogs';
import { buildDemoLog } from './logFixtures';
import { createTrainerMocks, type TrainerMocks } from './mockTrainer';
import { createMockGuides, createMockJudge, createMockPractice } from './mockLearn';
import { MOCK_GUIDES } from './mockGuides';

const syncLog = getLogger('sync');
const queueLog = getLogger('queue');
const analyzerLog = getLogger('analyzer');

export interface MockServicesOptions {
  /** Reference time for fixture dates. Defaults to Date.now(). */
  now?: number;
  /** Milliseconds per simulated engine ply. 0 runs on the next macrotask. */
  plyDelayMs?: number;
  /** Milliseconds per simulated import step. */
  syncStepMs?: number;
  /** Override the fixture set, e.g. [] for an empty archive. Defaults to DEMO_FIXTURES. */
  fixtures?: readonly GameFixture[];
  /** Seed the demo log with a sample session. Default true. */
  seedLogs?: boolean;
  /** Start with three repertoires and cards to train. Default true. */
  seedRepertoires?: boolean;
  /** Written guides; default the Caro-Kann (Black) and Italian (White) guides. */
  guides?: readonly OpeningGuide[];
  /** Simulated engine time per judged move. Default 300 ms. */
  judgeDelayMs?: number;
  /** Pretend a Lichess token is saved. Default none, so Connect shows the token flow. */
  explorerToken?: string | null;
  /** Simulated explorer latency per request. Default 40 ms. */
  explorerDelayMs?: number;
}

export interface MockServices extends AppServices {
  /** Test hook: finish the given game's analysis immediately. */
  completeAnalysis(gameId: string): void;
  /** Resolves once the demo repertoires are seeded. */
  trainerReady: Promise<void>;
}

/** Hand-written reference games plus generated volume, so the demo looks like a real archive. */
export const DEMO_FIXTURES: readonly GameFixture[] = [...GAME_FIXTURES, ...DEMO_GAMES];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function matches(game: Game, filter: GameFilter | undefined): boolean {
  if (!filter) return true;
  if (filter.site && game.site !== filter.site) return false;
  if (filter.timeClass && game.timeClass !== filter.timeClass) return false;
  if (filter.since !== undefined && game.playedAt < filter.since) return false;
  return true;
}

function createRepo(clock: () => number): GameRepository & {
  games: Map<string, Game>;
  analyses: Map<string, GameAnalysis>;
} {
  const games = new Map<string, Game>();
  const analyses = new Map<string, GameAnalysis>();
  const syncStates = new Map<string, SyncState>();

  const sorted = (filter?: GameFilter) => {
    const list = [...games.values()].filter((g) => matches(g, filter)).sort((a, b) => b.playedAt - a.playedAt);
    return filter?.limit !== undefined ? list.slice(0, filter.limit) : list;
  };
  // Same rules as the real repository (core/rules), so the demo matches production.
  const windowGames = (now = clock()) => {
    const current = currentRatingsFrom(sorted({}));
    return sorted({ since: now - WINDOW_DAYS * DAY_MS }).filter((g) => isEligible(g, now, current)).slice(0, WINDOW_CAP);
  };

  return {
    games,
    analyses,
    async upsertGames(list) {
      let added = 0;
      for (const g of list) {
        if (!games.has(g.id)) added += 1;
        games.set(g.id, g);
      }
      return added;
    },
    async getGame(id) {
      return games.get(id);
    },
    async listGames(filter) {
      return sorted(filter);
    },
    async countGames(filter) {
      return sorted(filter).length;
    },
    async getAnalyzedWindow(now) {
      return windowGames(now);
    },
    async currentRatings() {
      return currentRatingsFrom(sorted({}));
    },
    async saveAnalysis(analysis) {
      analyses.set(analysis.gameId, analysis);
    },
    async getAnalysis(gameId) {
      return analyses.get(gameId);
    },
    async listSummaries(gameIds) {
      const ids = gameIds ?? [...analyses.keys()];
      return ids.flatMap((id): GameSummary[] => {
        const a = analyses.get(id);
        return a ? [a.summary] : [];
      });
    },
    async pruneOutsideWindow(now) {
      const inWindow = new Set(windowGames(now).map((g) => g.id));
      let pruned = 0;
      for (const [id, a] of analyses) {
        if (!inWindow.has(id) && a.moves) {
          analyses.set(id, { ...a, moves: undefined });
          pruned += 1;
        }
      }
      return pruned;
    },
    async getSyncState(site, username) {
      return syncStates.get(`${site}:${username}`);
    },
    async setSyncState(state) {
      syncStates.set(`${state.site}:${state.username}`, state);
    },
  };
}

/**
 * In-memory AppServices with fixture games, analyses and a fake queue that
 * "analyzes" pending games on timers. Used until the lead wires real services.
 */
export function createMockServices(options: MockServicesOptions = {}): MockServices {
  const now = options.now ?? Date.now();
  const plyDelayMs = options.plyDelayMs ?? 120;
  const syncStepMs = options.syncStepMs ?? 250;
  const repo = createRepo(() => now);
  const fixtures = new Map<string, GameFixture>();

  for (const f of options.fixtures ?? DEMO_FIXTURES) {
    const game = buildGame(f, now);
    fixtures.set(game.id, f);
    repo.games.set(game.id, game);
    if (f.analysis !== 'none') {
      repo.analyses.set(game.id, buildAnalysis(game, f, now, f.analysis === 'full'));
    }
  }

  // ---- fake queue ----
  const pendingIds: string[] = [];
  let done = repo.analyses.size;
  let errors = 0;
  const failed: QueueEntry[] = [];
  let running = false;
  let current: { gameId: string; ply: number; total: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progressListeners = new Set<(p: QueueProgress) => void>();
  const analyzedListeners = new Set<(a: GameAnalysis) => void>();

  const progress = (): QueueProgress => {
    const p: QueueProgress = { pending: pendingIds.length, done, errors, running };
    if (current) {
      p.currentGameId = current.gameId;
      p.currentPly = current.ply;
      p.currentTotalPlies = current.total;
    }
    return p;
  };
  const emit = () => {
    const p = progress();
    for (const l of progressListeners) l(p);
  };

  const finish = (gameId: string) => {
    const game = repo.games.get(gameId);
    const f = fixtures.get(gameId);
    const idx = pendingIds.indexOf(gameId);
    if (idx >= 0) pendingIds.splice(idx, 1);
    if (current?.gameId === gameId) current = undefined;
    if (!game || !f) {
      errors += 1;
      failed.push({ gameId, status: 'error', enqueuedAt: Date.now(), updatedAt: Date.now(), error: 'No fixture for this game' });
      emit();
      return;
    }
    const analysis = buildAnalysis(game, f, Date.now(), true);
    repo.analyses.set(gameId, analysis);
    done += 1;
    analyzerLog.info('analyzer.game_done', 'Game analyzed', { gameId, plies: game.sanMoves.length });
    for (const l of analyzedListeners) l(analysis);
    emit();
  };

  const step = () => {
    timer = undefined;
    if (!running) return;
    if (!current) {
      const next = pendingIds[0];
      if (!next) {
        running = false;
        queueLog.info('queue.drained', 'All queued games analyzed', { done, errors });
        emit();
        return;
      }
      current = { gameId: next, ply: 0, total: repo.games.get(next)?.sanMoves.length ?? 0 };
    }
    if (current.ply >= current.total) {
      finish(current.gameId);
    } else {
      current.ply += 1;
      emit();
    }
    timer = setTimeout(step, plyDelayMs);
  };

  const queue: AnalysisQueue = {
    async enqueue(gameIds) {
      for (const id of gameIds) {
        if (!pendingIds.includes(id) && !repo.analyses.has(id)) pendingIds.push(id);
      }
      emit();
    },
    start() {
      if (running) return;
      running = true;
      emit();
      timer ??= setTimeout(step, plyDelayMs);
    },
    pause() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = undefined;
      emit();
    },
    progress,
    subscribe(listener) {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    onGameAnalyzed(listener) {
      analyzedListeners.add(listener);
      return () => analyzedListeners.delete(listener);
    },
    async failures() {
      return [...failed];
    },
    async retainOnly(gameIds) {
      const keep = new Set(gameIds);
      const before = pendingIds.length;
      for (let i = pendingIds.length - 1; i >= 0; i--) {
        const id = pendingIds[i]!;
        if (!keep.has(id) && id !== current?.gameId) pendingIds.splice(i, 1);
      }
      emit();
      return before - pendingIds.length;
    },
  };

  // Games in the window without analysis start out queued (paused), like a
  // returning user whose previous session was interrupted.
  for (const g of [...repo.games.values()].sort((a, b) => b.playedAt - a.playedAt)) {
    const inWindow = g.playedAt >= now - WINDOW_DAYS * DAY_MS;
    if (inWindow && !repo.analyses.has(g.id)) pendingIds.push(g.id);
  }

  const sync = async (usernames: Usernames, onProgress?: (p: SyncProgress) => void): Promise<SyncResult> => {
    const result: SyncResult = { newGames: 0, errors: [] };
    const finished = syncLog.time('sync.finished', 'Sync finished');
    const sites: [Site, string | undefined][] = [
      ['lichess', usernames.lichess?.trim()],
      ['chesscom', usernames.chesscom?.trim()],
    ];
    const active = sites.filter(([, u]) => u).map(([site]) => site);
    syncLog.info('sync.started', `Sync started for ${active.join(' and ') || 'no site'}`, { sites: active });
    await Promise.all(
      sites.map(async ([site, username]) => {
        if (!username) return;
        // Any username containing "unknown" simulates a missing account.
        if (username.toLowerCase().includes('unknown')) {
          await sleep(syncStepMs);
          const message = `User "${username}" was not found.`;
          const err = Object.assign(new Error(message), { status: 404 });
          getLogger(`import.${site}`).warn('http.response', `${site} answered 404: user not found`, {
            site,
            url: site === 'lichess' ? `https://lichess.org/api/user/${username}` : `https://api.chess.com/pub/player/${username}`,
            status: 404,
          });
          syncLog.error('sync.site_failed', `${site}: sync failed`, { site, username }, err);
          result.errors.push({ site, message });
          onProgress?.({ site, imported: 0, done: true, error: message });
          return;
        }
        const total = [...repo.games.values()].filter((g) => g.site === site).length;
        for (let imported = 0; imported <= total; imported += 2) {
          onProgress?.({ site, imported: Math.min(imported, total), done: false });
          await sleep(syncStepMs);
        }
        await repo.setSyncState({ site, username, lastSyncAt: Date.now(), lastGameAt: now });
        syncLog.info('sync.site_done', `${site}: ${total} games checked`, { site, checked: total });
        onProgress?.({ site, imported: total, done: true });
      }),
    );
    finished({ newGames: result.newGames, errors: result.errors.length });
    const window = await repo.getAnalyzedWindow(now);
    await queue.enqueue(window.map((g) => g.id));
    queue.start();
    return result;
  };

  const stats: StatsService = {
    async getDashboard(filter, at = now) {
      const games = await repo.listGames();
      return computeDashboard(games, await repo.listSummaries(games.map((g) => g.id)), filter, at);
    },
  };

  const guides = createMockGuides(options.guides ?? MOCK_GUIDES);
  // The judge asks the trainer about replaced moves, and the trainer's reviews use the judge.
  let trainerRef: TrainerMocks | undefined;
  const judge = createMockJudge(options.judgeDelayMs ?? 300, (epd, san) => trainerRef?.knownLoss(epd, san));
  const trainer = createTrainerMocks({
    repo,
    now,
    explorerDelayMs: options.explorerDelayMs ?? 40,
    token: options.explorerToken ?? null,
    seed: options.seedRepertoires !== false,
    learn: { judge, guides },
  });
  trainerRef = trainer;
  const practice = createMockPractice({ store: trainer.repertoires, guides, judge });

  const logs = new MockLogStore(sessionId());
  if (options.seedLogs !== false) logs.seed(buildDemoLog(now, logs.sessionId));
  configureLogging({ sinks: [logs] });
  getLogger('app').info('app.demo_mode', 'Demo mode: fixture games and a sample log; nothing is fetched.');

  return {
    repo,
    queue,
    logs,
    stats,
    catalog: trainer.catalog,
    explorer: trainer.explorer,
    repertoires: trainer.repertoires,
    discovery: trainer.discovery,
    builder: trainer.builder,
    training: trainer.training,
    guides,
    judge,
    practice,
    sync,
    completeAnalysis: finish,
    trainerReady: trainer.ready,
  };
}
