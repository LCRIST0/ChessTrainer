import { isAbortError } from '../abort';
import { createBrowserEngine, ENGINE_IDS, pickThreadCount, StockfishEngine } from '../stockfishEngine';
import { createEmitter, type UciTransport } from '../transport';
import { captureLogs } from './logCapture';

const WHITE_TO_MOVE = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

/** Fake engine process: records commands, answers the handshake, and lets tests emit lines. */
class FakeTransport implements UciTransport {
  sent: string[] = [];
  terminated = false;
  private readonly lines = createEmitter<string>();
  private readonly errors = createEmitter<Error>();
  /** Auto-reply to `go`; tests can replace it. */
  onGo: (cmd: string) => string[] | undefined = () => undefined;

  send(cmd: string): void {
    this.sent.push(cmd);
    if (cmd === 'uci') this.emitLater(['id name Fake', 'uciok']);
    if (cmd === 'isready') this.emitLater(['readyok']);
    if (cmd.startsWith('go')) {
      const reply = this.onGo(cmd);
      if (reply) this.emitLater(reply);
    }
  }
  onLine(cb: (line: string) => void) {
    return this.lines.add(cb);
  }
  onError(cb: (err: Error) => void) {
    return this.errors.add(cb);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(...lines: string[]): void {
    for (const l of lines) this.lines.emit(l);
  }
  fail(err: Error): void {
    this.errors.emit(err);
  }
  private emitLater(lines: string[]): void {
    queueMicrotask(() => this.emit(...lines));
  }
  searches(): string[] {
    return this.sent.filter((c) => c.startsWith('position') || c.startsWith('go') || c === 'stop');
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('StockfishEngine', () => {
  it('runs the UCI handshake once with Hash and optional Threads', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x', { threads: 3 });
    await Promise.all([engine.init(), engine.init()]);
    expect(t.sent).toEqual(['uci', 'setoption name Hash value 32', 'setoption name Threads value 3', 'isready']);
  });

  it('rejects init when the engine never answers', async () => {
    const t = new FakeTransport();
    t.send = (cmd) => t.sent.push(cmd) && undefined;
    const engine = new StockfishEngine(t, 'x', { initTimeoutMs: 10 });
    await expect(engine.init()).rejects.toThrow(/did not answer "uci"/);
  });

  it('rejects init when the worker reports an error', async () => {
    const t = new FakeTransport();
    t.send = (cmd) => t.sent.push(cmd) && undefined;
    const engine = new StockfishEngine(t, 'x');
    const p = engine.init();
    t.fail(new Error('wasm failed'));
    await expect(p).rejects.toThrow('wasm failed');
  });

  it('resolves with the deepest exact info, converted to White, and the bestmove', async () => {
    const t = new FakeTransport();
    t.onGo = () => [
      'info string NNUE enabled',
      'info depth 9 seldepth 12 multipv 1 score cp 50 pv e7e5',
      'info depth 10 seldepth 14 multipv 2 score cp -90 pv a7a6',
      'info depth 10 seldepth 14 multipv 1 score cp 41 upperbound pv e7e5',
      'info depth 10 seldepth 14 multipv 1 score cp 32 pv e7e5 g1f3',
      'bestmove e7e5 ponder g1f3',
    ];
    const engine = new StockfishEngine(t, 'x');
    const ev = await engine.evaluate(BLACK_TO_MOVE, { depth: 10 });
    expect(ev).toEqual({ fen: BLACK_TO_MOVE, cp: -32, depth: 10, bestMoveUci: 'e7e5' });
    expect(t.searches()).toEqual([`position fen ${BLACK_TO_MOVE}`, 'go depth 10']);
  });

  it('reports mate scores from White’s point of view', async () => {
    const t = new FakeTransport();
    t.onGo = () => ['info depth 3 score mate 2 pv d8h4', 'bestmove d8h4'];
    const engine = new StockfishEngine(t, 'x');
    expect(await engine.evaluate(BLACK_TO_MOVE, { depth: 3 })).toMatchObject({ mate: -2, depth: 3 });
  });

  it('handles positions without legal moves', async () => {
    const t = new FakeTransport();
    t.onGo = () => ['info depth 0 score mate 0', 'bestmove (none)'];
    const engine = new StockfishEngine(t, 'x');
    const ev = await engine.evaluate(WHITE_TO_MOVE, { depth: 10 });
    expect(ev).toEqual({ fen: WHITE_TO_MOVE, mate: 0, depth: 0 });
  });

  it('serializes searches: the next position is sent only after the previous bestmove', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    const a = engine.evaluate(WHITE_TO_MOVE, { depth: 5 });
    const b = engine.evaluate(BLACK_TO_MOVE, { depth: 6 });
    await flush();
    expect(t.searches()).toEqual([`position fen ${WHITE_TO_MOVE}`, 'go depth 5']);

    t.emit('info depth 5 score cp 20 pv g1f3', 'bestmove g1f3');
    expect(await a).toMatchObject({ cp: 20, bestMoveUci: 'g1f3' });
    await flush();
    expect(t.searches().slice(2)).toEqual([`position fen ${BLACK_TO_MOVE}`, 'go depth 6']);

    t.emit('info depth 6 score cp 20 pv e7e5', 'bestmove e7e5');
    expect(await b).toMatchObject({ cp: -20, bestMoveUci: 'e7e5' });
  });

  it('on abort sends stop, waits for its bestmove, then rejects with AbortError', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    const controller = new AbortController();
    const a = engine.evaluate(WHITE_TO_MOVE, { depth: 30, signal: controller.signal });
    const b = engine.evaluate(BLACK_TO_MOVE, { depth: 8 });
    await flush();
    t.emit('info depth 12 score cp 20 pv g1f3');
    controller.abort();
    expect(t.sent.at(-1)).toBe('stop');

    let settled = false;
    a.catch(() => undefined).finally(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    // The queued search must not start while the stopped one is still running.
    expect(t.searches().filter((c) => c.startsWith('go'))).toHaveLength(1);

    t.emit('bestmove g1f3');
    const err = await a.catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);

    await flush();
    t.emit('info depth 8 score cp 5 pv e7e5', 'bestmove e7e5');
    expect(await b).toMatchObject({ cp: -5, depth: 8 });
  });

  it('rejects immediately for an already-aborted signal, without touching the engine', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    const controller = new AbortController();
    controller.abort();
    const err = await engine.evaluate(WHITE_TO_MOVE, { depth: 5, signal: controller.signal }).catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(t.sent).toEqual([]);
  });

  it('drops a queued search whose signal aborts before it starts', async () => {
    const t = new FakeTransport();
    t.onGo = (cmd) => (cmd === 'go depth 1' ? ['info depth 1 score cp 0', 'bestmove e2e4'] : undefined);
    const engine = new StockfishEngine(t, 'x');
    const controller = new AbortController();
    const first = engine.evaluate(WHITE_TO_MOVE, { depth: 1 });
    const second = engine.evaluate(WHITE_TO_MOVE, { depth: 2, signal: controller.signal });
    controller.abort();
    await first;
    expect(isAbortError(await second.catch((e: unknown) => e))).toBe(true);
    expect(t.sent).not.toContain('go depth 2');
  });

  it('rejects the running search on terminate', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    const a = engine.evaluate(WHITE_TO_MOVE, { depth: 30 });
    await flush();
    engine.terminate();
    await expect(a).rejects.toThrow('Engine terminated');
    expect(t.terminated).toBe(true);
    await expect(engine.evaluate(WHITE_TO_MOVE, { depth: 1 })).rejects.toThrow('Engine terminated');
  });
});

describe('browser engine selection helpers', () => {
  it('leaves a core for the UI and caps threads at 4', () => {
    expect(pickThreadCount(1)).toBe(1);
    expect(pickThreadCount(2)).toBe(1);
    expect(pickThreadCount(4)).toBe(3);
    expect(pickThreadCount(16)).toBe(4);
    expect(pickThreadCount(undefined)).toBe(1);
  });

  it('uses the expected build ids', () => {
    expect(ENGINE_IDS).toEqual({ multiThreaded: 'stockfish-19-lite', singleThreaded: 'stockfish-19-lite-single' });
  });

  describe('createBrowserEngine', () => {
    const urls: string[] = [];
    const posted: unknown[] = [];
    /** Minimal Worker that answers the UCI handshake. */
    class StubWorker {
      private listener?: (ev: { data: unknown }) => void;
      constructor(url: string) {
        urls.push(url);
      }
      addEventListener(type: string, cb: (ev: { data: unknown }) => void) {
        if (type === 'message') this.listener = cb;
      }
      postMessage(msg: unknown) {
        posted.push(msg);
        const reply = msg === 'uci' ? 'uciok' : msg === 'isready' ? 'readyok' : undefined;
        if (reply) queueMicrotask(() => this.listener?.({ data: reply }));
      }
      terminate() {}
    }

    beforeEach(() => {
      urls.length = 0;
      posted.length = 0;
      vi.stubGlobal('Worker', StubWorker);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('uses the single-threaded build without cross-origin isolation', async () => {
      vi.stubGlobal('crossOriginIsolated', false);
      const engine = createBrowserEngine();
      expect(engine.id).toBe('stockfish-19-lite-single');
      expect(urls).toEqual(['/engine/stockfish-19-lite-single.js']);
      await engine.init();
      expect(posted.some((m) => String(m).includes('Threads'))).toBe(false);
    });

    it('uses the multi-threaded build with Threads when isolated', async () => {
      vi.stubGlobal('crossOriginIsolated', true);
      vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
      const engine = createBrowserEngine();
      expect(engine.id).toBe('stockfish-19-lite');
      expect(urls).toEqual(['/engine/stockfish-19-lite.js']);
      await engine.init();
      expect(posted).toContain('setoption name Threads value 4');
    });
  });
});

describe('StockfishEngine logging', () => {
  const logs = captureLogs();
  afterEach(() => vi.unstubAllGlobals());

  it('logs engine.starting with the environment, then engine.ready with the init time', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const engine = new StockfishEngine(new FakeTransport(), 'sf-test', { threads: 3, url: '/engine/sf.js' });
    await engine.init();

    expect(logs.one('engine.starting')).toMatchObject({
      level: 'info',
      scope: 'engine',
      data: { id: 'sf-test', url: '/engine/sf.js', threads: 3, crossOriginIsolated: true, hardwareConcurrency: 8 },
    });
    const ready = logs.one('engine.ready');
    expect(ready).toMatchObject({ level: 'info', data: { id: 'sf-test' } });
    expect(typeof ready.data!.ms).toBe('number');
    expect(logs.entries('engine.init_failed')).toEqual([]);
  });

  it('logs engine.init_failed with the step, time and error on timeout', async () => {
    const t = new FakeTransport();
    t.send = (cmd) => t.sent.push(cmd) && undefined;
    const engine = new StockfishEngine(t, 'x', { initTimeoutMs: 10 });
    await expect(engine.init()).rejects.toThrow();

    const failed = logs.one('engine.init_failed');
    expect(failed).toMatchObject({
      level: 'error',
      data: { id: 'x', step: 'uci', timeoutMs: 10 },
      error: { message: 'Engine did not answer "uci" within 10 ms' },
    });
    expect(typeof failed.data!.ms).toBe('number');
    expect(logs.entries('engine.ready')).toEqual([]);
  });

  it('reports a worker error during init once, as engine.init_failed', async () => {
    const t = new FakeTransport();
    t.send = (cmd) => t.sent.push(cmd) && undefined;
    const engine = new StockfishEngine(t, 'x');
    const p = engine.init();
    t.fail(new Error('wasm failed'));
    await expect(p).rejects.toThrow('wasm failed');

    expect(logs.one('engine.init_failed')).toMatchObject({ error: { message: 'wasm failed' } });
    expect(logs.entries('engine.worker_error')).toEqual([]);
  });

  it('logs engine.worker_error for failures after init, and rejects the running search', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    await engine.init();
    const search = engine.evaluate(WHITE_TO_MOVE, { depth: 10 });
    await flush();
    t.fail(new Error('out of memory'));
    await expect(search).rejects.toThrow('out of memory');

    expect(logs.one('engine.worker_error')).toMatchObject({
      level: 'error',
      data: { id: 'x', phase: 'ready' },
      error: { message: 'out of memory' },
    });
  });

  it('logs an aborted search at debug level only', async () => {
    const t = new FakeTransport();
    const engine = new StockfishEngine(t, 'x');
    const controller = new AbortController();
    const search = engine.evaluate(WHITE_TO_MOVE, { depth: 30, signal: controller.signal });
    await flush();
    t.emit('info depth 12 score cp 20 pv g1f3');
    controller.abort();
    t.emit('bestmove g1f3');
    await expect(search).rejects.toSatisfy(isAbortError);

    expect(logs.one('engine.search_aborted')).toMatchObject({ level: 'debug', data: { id: 'x', depth: 30, reachedDepth: 12 } });
    expect(logs.entries().filter((e) => e.level === 'warn' || e.level === 'error')).toEqual([]);
  });

  it('reports a throwing output listener as engine.listener_error and keeps going', () => {
    const emitter = createEmitter<string>();
    const seen: string[] = [];
    emitter.add(() => {
      throw new Error('listener bug');
    });
    emitter.add((v) => seen.push(v));
    emitter.emit('line');
    expect(seen).toEqual(['line']);
    expect(logs.one('engine.listener_error')).toMatchObject({ level: 'warn', error: { message: 'listener bug' } });
  });
});
