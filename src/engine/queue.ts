import type { AnalysisQueue, Analyzer, QueueProgress, QueueStore } from '@/core/contracts';
import type { Game, GameAnalysis, QueueEntry } from '@/core/types';
import { createEmitter } from './transport';

export interface AnalysisQueueDeps {
  store: QueueStore;
  loadGame(id: string): Promise<Game | undefined>;
  saveAnalysis(analysis: GameAnalysis): Promise<void>;
  analyzer: Analyzer;
  now?: () => number;
}

/**
 * Analyzes queued games one at a time, oldest enqueued first. The store is the
 * source of truth for what is left, so a new instance after a reload picks up
 * where the last one stopped once start() is called.
 *
 * 'shallow-done' is never written here (a game's two passes run in one call),
 * but entries in that state are treated as pending in case another writer uses it.
 */
export class PersistentAnalysisQueue implements AnalysisQueue {
  private readonly deps: AnalysisQueueDeps;
  private readonly now: () => number;
  private readonly progressEmitter = createEmitter<QueueProgress>();
  private readonly analyzedEmitter = createEmitter<GameAnalysis>();
  private state: QueueProgress = { pending: 0, done: 0, errors: 0, running: false };
  /** User intent: true between start() and pause(). */
  private started = false;
  private loopActive = false;
  private current?: AbortController;
  /** Keeps one enqueue batch in call order even when Date.now() does not advance. */
  private lastEnqueuedAt = 0;

  constructor(deps: AnalysisQueueDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    void this.refreshCounts().catch(() => undefined);
  }

  async enqueue(gameIds: string[]): Promise<void> {
    const { store } = this.deps;
    const fresh: QueueEntry[] = [];
    const seen = new Set<string>();
    for (const gameId of gameIds) {
      if (seen.has(gameId)) continue;
      seen.add(gameId);
      const existing = await store.get(gameId);
      // Errors may be retried by enqueueing again; anything else is already handled.
      if (existing && existing.status !== 'error') continue;
      const at = Math.max(this.now(), this.lastEnqueuedAt + 1);
      this.lastEnqueuedAt = at;
      fresh.push({ gameId, status: 'pending', enqueuedAt: at, updatedAt: at });
    }
    if (fresh.length > 0) await store.put(fresh);
    await this.refreshCounts();
    if (this.started) this.kick();
  }

  start(): void {
    this.started = true;
    this.kick();
  }

  pause(): void {
    this.started = false;
    // The aborted game stays 'pending' and is picked up first on the next start().
    this.current?.abort();
  }

  progress(): QueueProgress {
    return { ...this.state };
  }

  subscribe(listener: (p: QueueProgress) => void): () => void {
    return this.progressEmitter.add(listener);
  }

  onGameAnalyzed(listener: (analysis: GameAnalysis) => void): () => void {
    return this.analyzedEmitter.add(listener);
  }

  failures(): Promise<QueueEntry[]> {
    return this.deps.store.listByStatus('error');
  }

  private kick(): void {
    if (this.loopActive) return;
    this.loopActive = true;
    this.update({ running: true });
    void this.loop().finally(() => {
      this.loopActive = false;
      this.update({ running: false, currentGameId: undefined, currentPly: undefined, currentTotalPlies: undefined });
      // start() may have been called again while the loop was winding down.
      if (this.started) void this.hasPending().then((more) => more && this.started && this.kick());
    });
  }

  private async loop(): Promise<void> {
    try {
      while (this.started) {
        const entry = await this.nextPending();
        if (!entry) return;
        await this.runOne(entry);
      }
    } catch (err) {
      // Store failures stop the loop rather than spinning; the next start() retries.
      console.error('analysis queue stopped', err);
      this.started = false;
    }
  }

  private async runOne(entry: QueueEntry): Promise<void> {
    const { store, loadGame, saveAnalysis, analyzer } = this.deps;
    const controller = new AbortController();
    this.current = controller;
    this.update({ currentGameId: entry.gameId, currentPly: 0, currentTotalPlies: undefined });
    try {
      const game = await loadGame(entry.gameId);
      if (!game) throw new Error(`Game ${entry.gameId} not found`);
      const analysis = await analyzer.analyzeGame(game, {
        signal: controller.signal,
        onPly: (done, total) => this.update({ currentPly: done, currentTotalPlies: total }),
      });
      if (controller.signal.aborted) return;
      await saveAnalysis(analysis);
      await store.put([{ ...entry, status: 'done', updatedAt: this.now(), error: undefined }]);
      await this.refreshCounts();
      this.analyzedEmitter.emit(analysis);
    } catch (err) {
      // Paused: leave the entry pending, whatever error the abort surfaced as.
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      await store.put([{ ...entry, status: 'error', error: message, updatedAt: this.now() }]);
      await this.refreshCounts();
    } finally {
      this.current = undefined;
      this.update({ currentGameId: undefined, currentPly: undefined, currentTotalPlies: undefined });
    }
  }

  private async nextPending(): Promise<QueueEntry | undefined> {
    const { store } = this.deps;
    const [pending, shallow] = await Promise.all([store.listByStatus('pending'), store.listByStatus('shallow-done')]);
    return [...pending, ...shallow].sort((a, b) => a.enqueuedAt - b.enqueuedAt)[0];
  }

  private async hasPending(): Promise<boolean> {
    return (await this.nextPending().catch(() => undefined)) !== undefined;
  }

  private async refreshCounts(): Promise<void> {
    const { store } = this.deps;
    const [pending, shallow, done, errors] = await Promise.all([
      store.listByStatus('pending'),
      store.listByStatus('shallow-done'),
      store.listByStatus('done'),
      store.listByStatus('error'),
    ]);
    this.update({ pending: pending.length + shallow.length, done: done.length, errors: errors.length });
  }

  private update(patch: Partial<QueueProgress>): void {
    const next: QueueProgress = { ...this.state, ...patch };
    // Keep snapshots free of explicit `undefined` keys so equality checks in UIs stay simple.
    for (const key of Object.keys(next) as (keyof QueueProgress)[]) {
      if (next[key] === undefined) delete next[key];
    }
    this.state = next;
    this.progressEmitter.emit(this.progress());
  }
}
