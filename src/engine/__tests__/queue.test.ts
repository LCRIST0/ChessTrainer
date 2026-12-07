import type { AnalyzeOptions, Analyzer, QueueProgress } from '@/core/contracts';
import type { Game, GameAnalysis } from '@/core/types';
import { abortError } from '../abort';
import { MemoryQueueStore } from '../memoryQueueStore';
import { PersistentAnalysisQueue } from '../queue';
import { captureLogs } from './logCapture';

const game = (id: string) => ({ id, sanMoves: ['e4'] }) as unknown as Game;

const analysisOf = (gameId: string): GameAnalysis => ({
  gameId,
  engine: 'fake',
  analyzedAt: 0,
  summary: { gameId, accuracy: 90, counts: { best: 0, good: 1, inaccuracy: 0, mistake: 0, blunder: 0 } },
});

/** Analyzer whose games finish only when the test says so (or immediately with `auto`). */
class ControlledAnalyzer implements Analyzer {
  started: string[] = [];
  auto = true;
  failFor = new Set<string>();
  private resolvers = new Map<string, () => void>();

  analyzeGame(g: Game, opts: AnalyzeOptions = {}): Promise<GameAnalysis> {
    this.started.push(g.id);
    opts.onPly?.(1, 2);
    if (this.failFor.has(g.id)) return Promise.reject(new Error(`boom ${g.id}`));
    if (this.auto) return Promise.resolve(analysisOf(g.id));
    return new Promise((resolve, reject) => {
      opts.signal?.addEventListener('abort', () => reject(abortError()));
      this.resolvers.set(g.id, () => resolve(analysisOf(g.id)));
    });
  }
  finish(id: string): void {
    this.resolvers.get(id)?.();
  }
}

function setup(store = new MemoryQueueStore(), analyzer = new ControlledAnalyzer()) {
  const saved: GameAnalysis[] = [];
  let clock = 1000;
  const queue = new PersistentAnalysisQueue({
    store,
    analyzer,
    loadGame: async (id) => (id.startsWith('missing') ? undefined : game(id)),
    saveAnalysis: async (a) => void saved.push(a),
    now: () => clock++,
  });
  return { queue, store, analyzer, saved };
}

/** Resolves when the queue reports idle with nothing pending. */
function drained(queue: PersistentAnalysisQueue): Promise<QueueProgress> {
  return new Promise((resolve) => {
    const check = (p: QueueProgress) => {
      if (!p.running && p.pending === 0) {
        off();
        resolve(p);
      }
    };
    const off = queue.subscribe(check);
    check(queue.progress());
  });
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 0));
  expect(cond()).toBe(true);
};

describe('PersistentAnalysisQueue', () => {
  it('analyzes oldest enqueued first, one at a time, and saves each result', async () => {
    const { queue, analyzer, saved, store } = setup();
    await queue.enqueue(['g1', 'g2']);
    await queue.enqueue(['g3']);
    const analyzed: string[] = [];
    queue.onGameAnalyzed((a) => analyzed.push(a.gameId));

    queue.start();
    const final = await drained(queue);

    expect(analyzer.started).toEqual(['g1', 'g2', 'g3']);
    expect(saved.map((a) => a.gameId)).toEqual(['g1', 'g2', 'g3']);
    expect(analyzed).toEqual(['g1', 'g2', 'g3']);
    expect(final).toMatchObject({ pending: 0, done: 3, errors: 0, running: false });
    expect(final.currentGameId).toBeUndefined();
    expect((await store.get('g2'))?.status).toBe('done');
  });

  it('skips ids already pending or done, and duplicates within a batch', async () => {
    const { queue, store, analyzer } = setup();
    await queue.enqueue(['g1', 'g1']);
    queue.start();
    await drained(queue);
    const doneAt = (await store.get('g1'))!.updatedAt;

    await queue.enqueue(['g1', 'g2']);
    await queue.enqueue(['g2']);
    expect(queue.progress().pending).toBeLessThanOrEqual(1);
    await drained(queue);
    expect(analyzer.started).toEqual(['g1', 'g2']);
    expect((await store.get('g1'))!.updatedAt).toBe(doneAt);
  });

  it('picks up games enqueued while running', async () => {
    const { queue, analyzer } = setup();
    queue.start();
    await queue.enqueue(['g1']);
    await drained(queue);
    await queue.enqueue(['g2']);
    await drained(queue);
    expect(analyzer.started).toEqual(['g1', 'g2']);
  });

  it('does not run until started', async () => {
    const { queue, analyzer } = setup();
    await queue.enqueue(['g1']);
    await new Promise((r) => setTimeout(r, 5));
    expect(analyzer.started).toEqual([]);
    expect(queue.progress()).toMatchObject({ pending: 1, running: false });
  });

  it('records errors and continues with the next game', async () => {
    const { queue, analyzer, store, saved } = setup();
    analyzer.failFor.add('bad');
    await queue.enqueue(['bad', 'missing-1', 'ok']);
    queue.start();
    const final = await drained(queue);

    expect(final).toMatchObject({ done: 1, errors: 2 });
    expect(saved.map((a) => a.gameId)).toEqual(['ok']);
    expect(await store.get('bad')).toMatchObject({ status: 'error', error: 'boom bad' });
    expect(await store.get('missing-1')).toMatchObject({ status: 'error', error: 'Game missing-1 not found' });
    const failures = await queue.failures();
    expect(failures.map((e) => e.gameId).sort()).toEqual(['bad', 'missing-1']);
  });

  it('retainOnly removes pending games outside the window and keeps the rest', async () => {
    const { queue, store } = setup();
    await queue.enqueue(['a', 'b', 'c']);
    const removed = await queue.retainOnly(['b']);
    expect(removed).toBe(2);
    expect((await store.listByStatus('pending')).map((e) => e.gameId)).toEqual(['b']);
    expect(queue.progress().pending).toBe(1);
    expect(await queue.retainOnly(['b'])).toBe(0);
  });

  it('re-enqueueing an errored game retries it', async () => {
    const { queue, analyzer, store } = setup();
    analyzer.failFor.add('flaky');
    await queue.enqueue(['flaky']);
    queue.start();
    await drained(queue);
    analyzer.failFor.clear();
    await queue.enqueue(['flaky']);
    await drained(queue);
    expect(await store.get('flaky')).toMatchObject({ status: 'done' });
  });

  it('reports the current game and ply while analyzing', async () => {
    const { queue, analyzer } = setup();
    analyzer.auto = false;
    const seen: QueueProgress[] = [];
    queue.subscribe((p) => seen.push(p));
    await queue.enqueue(['g1']);
    queue.start();
    await until(() => analyzer.started.length === 1);
    await until(() => queue.progress().currentPly === 1);
    expect(queue.progress()).toMatchObject({ running: true, currentGameId: 'g1', currentPly: 1, currentTotalPlies: 2 });
    analyzer.finish('g1');
    await drained(queue);
    expect(seen.some((p) => p.currentGameId === 'g1' && p.currentPly === 1)).toBe(true);
  });

  it('pause aborts the current game and leaves it pending; start resumes it first', async () => {
    const { queue, analyzer, store, saved } = setup();
    analyzer.auto = false;
    await queue.enqueue(['g1', 'g2']);
    queue.start();
    await until(() => analyzer.started.length === 1);

    queue.pause();
    await until(() => !queue.progress().running);
    expect(await store.get('g1')).toMatchObject({ status: 'pending' });
    expect(queue.progress()).toMatchObject({ pending: 2, done: 0, errors: 0 });
    expect(saved).toEqual([]);

    analyzer.auto = true;
    queue.start();
    await drained(queue);
    expect(analyzer.started).toEqual(['g1', 'g1', 'g2']);
    expect(saved.map((a) => a.gameId)).toEqual(['g1', 'g2']);
  });

  it('pause then immediate start does not run two games at once', async () => {
    const { queue, analyzer } = setup();
    analyzer.auto = false;
    await queue.enqueue(['g1', 'g2']);
    queue.start();
    await until(() => analyzer.started.length === 1);
    queue.pause();
    queue.start();
    await until(() => analyzer.started.length === 2);
    await new Promise((r) => setTimeout(r, 5));
    expect(analyzer.started).toEqual(['g1', 'g1']);
    analyzer.finish('g1');
    await until(() => analyzer.started.length === 3);
    analyzer.finish('g2');
    await drained(queue);
  });

  it('persists across instances: a new queue on the same store resumes pending games', async () => {
    const store = new MemoryQueueStore();
    const first = setup(store);
    first.analyzer.auto = false;
    await first.queue.enqueue(['g1', 'g2', 'g3']);
    first.queue.start();
    await until(() => first.analyzer.started.length === 1);
    first.analyzer.finish('g1');
    await until(() => first.analyzer.started.length === 2);
    // Simulate a reload mid-game: the first instance simply goes away.
    first.queue.pause();

    const second = setup(store);
    await until(() => second.queue.progress().pending === 2);
    expect(second.queue.progress()).toMatchObject({ pending: 2, done: 1, running: false });
    second.queue.start();
    await drained(second.queue);
    expect(second.analyzer.started).toEqual(['g2', 'g3']);
    expect(second.queue.progress()).toMatchObject({ pending: 0, done: 3 });
  });

  it('isolates listener errors and supports unsubscribe', async () => {
    const { queue } = setup();
    const calls: string[] = [];
    queue.onGameAnalyzed(() => {
      throw new Error('listener bug');
    });
    const off = queue.onGameAnalyzed((a) => calls.push(a.gameId));
    await queue.enqueue(['g1']);
    queue.start();
    await drained(queue);
    off();
    await queue.enqueue(['g2']);
    await drained(queue);
    expect(calls).toEqual(['g1']);
    expect(queue.progress().done).toBe(2);
  });
});

describe('PersistentAnalysisQueue logging', () => {
  const logs = captureLogs();

  it('logs enqueued with added, skipped and pending counts', async () => {
    const { queue } = setup();
    await queue.enqueue(['g1', 'g2', 'g1']);
    await queue.enqueue(['g2', 'g3']);
    expect(logs.entries('queue.enqueued').map((e) => e.data)).toEqual([
      { added: 2, skipped: 1, pending: 2 },
      { added: 1, skipped: 1, pending: 3 },
    ]);
  });

  it('logs started, game_started, game_done and drained for a clean run', async () => {
    const { queue } = setup();
    await queue.enqueue(['g1', 'g2']);
    queue.start();
    await drained(queue);

    expect(logs.one('queue.started')).toMatchObject({ level: 'info', data: { pending: 2 } });
    expect(logs.entries('queue.game_started').map((e) => [e.level, e.data!.gameId])).toEqual([
      ['debug', 'g1'],
      ['debug', 'g2'],
    ]);
    const done = logs.entries('queue.game_done');
    expect(done.map((e) => e.data!.gameId)).toEqual(['g1', 'g2']);
    for (const e of done) expect(typeof e.data!.ms).toBe('number');
    const drainedLog = logs.one('queue.drained');
    expect(drainedLog).toMatchObject({ level: 'info', data: { done: 2, errors: 0 } });
    expect(typeof drainedLog.data!.ms).toBe('number');
  });

  it('logs game_failed with the game id and error, and counts it in drained', async () => {
    const { queue, analyzer } = setup();
    analyzer.failFor.add('bad');
    await queue.enqueue(['bad', 'missing-1', 'ok']);
    queue.start();
    await drained(queue);

    const failed = logs.entries('queue.game_failed');
    expect(failed.map((e) => [e.level, e.data!.gameId, e.error!.message])).toEqual([
      ['error', 'bad', 'boom bad'],
      ['error', 'missing-1', 'Game missing-1 not found'],
    ]);
    expect(failed[0]!.message).toBe('Game bad could not be analyzed: boom bad');
    expect(logs.one('queue.drained')).toMatchObject({ data: { done: 1, errors: 2 } });
  });

  it('logs paused with the game being analyzed, and no failure for the aborted game', async () => {
    const { queue, analyzer } = setup();
    analyzer.auto = false;
    await queue.enqueue(['g1']);
    queue.start();
    await until(() => analyzer.started.length === 1);
    queue.pause();
    await until(() => !queue.progress().running);

    expect(logs.one('queue.paused')).toMatchObject({ level: 'info', data: { currentGameId: 'g1' } });
    expect(logs.entries('queue.game_failed')).toEqual([]);
    expect(logs.entries('queue.drained')).toEqual([]);
  });

  it('logs listener_error when a listener throws', async () => {
    const { queue } = setup();
    queue.onGameAnalyzed(() => {
      throw new Error('listener bug');
    });
    await queue.enqueue(['g1']);
    queue.start();
    await drained(queue);
    expect(logs.one('queue.listener_error')).toMatchObject({ level: 'warn', error: { message: 'listener bug' } });
  });
});
