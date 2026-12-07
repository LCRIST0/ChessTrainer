import type { Engine, EvaluateOptions } from '@/core/contracts';
import type { PositionEval } from '@/core/types';
import { getLogger } from '@/log';
import { abortError } from './abort';
import { createWorkerTransport, type UciTransport } from './transport';
import { parseBestMove, parseInfoLine, toWhitePov, type UciInfo } from './uci';

export interface StockfishOptions {
  /** Transposition table size in MB. */
  hashMb?: number;
  /** Only meaningful for multi-threaded builds. */
  threads?: number;
  /** Rejects init() if the engine never answers (e.g. the WASM failed to load). */
  initTimeoutMs?: number;
  /** Where the engine was loaded from; only reported in the log. */
  url?: string;
}

const log = getLogger('engine');

type Phase = 'idle' | 'initializing' | 'ready' | 'failed';

const DEFAULTS = { hashMb: 32, initTimeoutMs: 30_000 };

/**
 * UCI driver for Stockfish. The engine handles one search at a time, so
 * evaluate() calls are serialized through a promise chain; a search is only
 * considered finished when its `bestmove` arrives, which keeps a stopped
 * search's late output from leaking into the next one.
 */
export class StockfishEngine implements Engine {
  readonly id: string;
  private readonly transport: UciTransport;
  private readonly options: StockfishOptions;
  private initPromise?: Promise<void>;
  private tail: Promise<unknown> = Promise.resolve();
  private terminated = false;
  private phase: Phase = 'idle';
  /** Rejects whatever is currently waiting on the engine (init or a search). */
  private failActive?: (err: Error) => void;

  constructor(transport: UciTransport, id: string, options: StockfishOptions = {}) {
    this.transport = transport;
    this.id = id;
    this.options = options;
    transport.onError?.((err) => this.onWorkerError(err));
  }

  init(): Promise<void> {
    this.initPromise ??= this.runInit();
    return this.initPromise;
  }

  evaluate(fen: string, opts: EvaluateOptions): Promise<PositionEval> {
    if (this.terminated) return Promise.reject(new Error('Engine terminated'));
    if (opts.signal?.aborted) return Promise.reject(abortError());
    const run = this.tail.then(async () => {
      await this.init();
      return this.search(fen, opts);
    });
    // The chain must survive a rejected search, or every later call would fail too.
    this.tail = run.catch(() => undefined);
    return run;
  }

  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    log.debug('engine.terminated', 'Analysis engine shut down', { id: this.id, phase: this.phase });
    this.failActive?.(new Error('Engine terminated'));
    this.transport.terminate();
  }

  private onWorkerError(err: Error): void {
    // During init the failure is reported once, as engine.init_failed.
    if (this.phase !== 'initializing') {
      log.error('engine.worker_error', `The analysis engine stopped working: ${err.message}`, { id: this.id, phase: this.phase }, err);
    }
    this.failActive?.(err);
  }

  private async runInit(): Promise<void> {
    const timeoutMs = this.options.initTimeoutMs ?? DEFAULTS.initTimeoutMs;
    const threads = this.options.threads === undefined ? 1 : Math.max(1, Math.floor(this.options.threads));
    const hashMb = this.options.hashMb ?? DEFAULTS.hashMb;
    this.phase = 'initializing';
    log.info('engine.starting', `Starting the analysis engine (${this.id})`, {
      id: this.id,
      url: this.options.url,
      threads,
      hashMb,
      crossOriginIsolated: globalThis.crossOriginIsolated === true,
      hardwareConcurrency: globalThis.navigator?.hardwareConcurrency,
    });
    const start = performance.now();
    let step = 'uci';
    try {
      await this.request('uci', (line) => line === 'uciok', timeoutMs);
      this.transport.send(`setoption name Hash value ${hashMb}`);
      if (this.options.threads !== undefined) this.transport.send(`setoption name Threads value ${threads}`);
      step = 'isready';
      await this.request('isready', (line) => line === 'readyok', timeoutMs);
    } catch (err) {
      this.phase = 'failed';
      // Shutting down mid-start is deliberate, not a failure.
      if (this.terminated) throw err;
      const ms = Math.round(performance.now() - start);
      const reason = err instanceof Error ? err.message : String(err);
      log.error('engine.init_failed', `The analysis engine could not start: ${reason}`, { id: this.id, url: this.options.url, step, ms, timeoutMs }, err);
      throw err;
    }
    this.phase = 'ready';
    log.info('engine.ready', `Analysis engine ready (${this.id})`, { id: this.id, ms: Math.round(performance.now() - start) });
  }

  /** Sends `cmd` and resolves on the first line matching `done`. */
  private request(cmd: string, done: (line: string) => boolean, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.terminated) {
        reject(new Error('Engine terminated'));
        return;
      }
      const timer = setTimeout(() => finish(new Error(`Engine did not answer "${cmd}" within ${timeoutMs} ms`)), timeoutMs);
      const off = this.transport.onLine((line) => {
        if (done(line)) finish();
      });
      const finish = (err?: Error) => {
        clearTimeout(timer);
        off();
        this.failActive = undefined;
        if (err) reject(err);
        else resolve();
      };
      this.failActive = finish;
      this.transport.send(cmd);
    });
  }

  private search(fen: string, { depth, signal }: EvaluateOptions): Promise<PositionEval> {
    return new Promise<PositionEval>((resolve, reject) => {
      if (this.terminated) {
        reject(new Error('Engine terminated'));
        return;
      }
      if (signal?.aborted) {
        reject(abortError());
        return;
      }

      let exact: UciInfo | undefined;
      let bounded: UciInfo | undefined;
      let stopped = false;

      const onAbort = () => {
        if (stopped) return;
        stopped = true;
        // Do not settle yet: the engine still owes a bestmove for this search.
        this.transport.send('stop');
      };
      const cleanup = () => {
        off();
        signal?.removeEventListener('abort', onAbort);
        this.failActive = undefined;
      };
      const off = this.transport.onLine((line) => {
        if (line.startsWith('info')) {
          const info = parseInfoLine(line);
          if (!info || info.multipv !== 1) return;
          // Bound scores come from aspiration-window fails; prefer the exact score of a depth.
          if (info.bound) {
            if (!bounded || info.depth >= bounded.depth) bounded = info;
          } else if (!exact || info.depth >= exact.depth) {
            exact = info;
          }
          return;
        }
        const best = parseBestMove(line);
        if (!best) return;
        cleanup();
        if (stopped) {
          // Pausing aborts searches all the time; only worth a debug line.
          log.debug('engine.search_aborted', 'Engine search stopped before finishing', { id: this.id, depth, reachedDepth: (exact ?? bounded)?.depth ?? 0 });
          reject(abortError());
          return;
        }
        resolve(toPositionEval(fen, exact ?? bounded, best.bestmove));
      });
      this.failActive = (err) => {
        cleanup();
        reject(err);
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      this.transport.send(`position fen ${fen}`);
      this.transport.send(`go depth ${depth}`);
    });
  }
}

function toPositionEval(fen: string, info: UciInfo | undefined, bestMove: string | undefined): PositionEval {
  // No score at all only happens for positions without legal moves; a draw score is the safe reading.
  const score = info ? toWhitePov(info, fen) : { cp: 0 };
  const result: PositionEval = { fen, depth: info?.depth ?? 0 };
  if (score.mate !== undefined) result.mate = score.mate;
  else result.cp = score.cp ?? 0;
  if (bestMove) result.bestMoveUci = bestMove;
  return result;
}

export const ENGINE_IDS = {
  multiThreaded: 'stockfish-19-lite',
  singleThreaded: 'stockfish-19-lite-single',
} as const;

/** Threads for the multi-threaded build: leave one core for the UI, cap at 4. */
export function pickThreadCount(hardwareConcurrency: number | undefined): number {
  return Math.max(1, Math.min(4, (hardwareConcurrency ?? 2) - 1));
}

/**
 * Engine for the app. The multi-threaded build needs SharedArrayBuffer, which
 * browsers only expose on cross-origin-isolated pages (COOP/COEP headers);
 * otherwise fall back to the single-threaded build. Files are copied into
 * public/engine/ by scripts/copy-engine.mjs.
 */
export function createBrowserEngine(): StockfishEngine {
  const base = import.meta.env.BASE_URL ?? '/';
  if (globalThis.crossOriginIsolated === true) {
    const threads = pickThreadCount(globalThis.navigator?.hardwareConcurrency);
    const url = `${base}engine/stockfish-19-lite.js`;
    return new StockfishEngine(createWorkerTransport(url), ENGINE_IDS.multiThreaded, { threads, url });
  }
  const url = `${base}engine/stockfish-19-lite-single.js`;
  return new StockfishEngine(createWorkerTransport(url), ENGINE_IDS.singleThreaded, { url });
}
