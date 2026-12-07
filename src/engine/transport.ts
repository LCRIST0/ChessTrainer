import { getLogger } from '@/log';

const log = getLogger('engine');

/** Line-oriented UCI channel to an engine process (Web Worker in the app, Node in tests). */
export interface UciTransport {
  send(cmd: string): void;
  /** Subscribes to engine output, one UCI line per call. Returns an unsubscribe function. */
  onLine(cb: (line: string) => void): () => void;
  /**
   * Optional: fires when the engine process itself fails (e.g. the WASM cannot load),
   * so pending requests can reject instead of waiting forever.
   */
  onError?(cb: (error: Error) => void): () => void;
  terminate(): void;
}

/**
 * Fans one source out to many listeners; listener errors must not break the channel.
 * `onListenerError` lets each owner report those errors under its own scope.
 */
export function createEmitter<T>(onListenerError: (err: unknown) => void = reportEngineListenerError) {
  const listeners = new Set<(value: T) => void>();
  return {
    add(cb: (value: T) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    emit(value: T): void {
      for (const cb of [...listeners]) {
        try {
          cb(value);
        } catch (err) {
          onListenerError(err);
        }
      }
    },
    clear(): void {
      listeners.clear();
    },
  };
}

function reportEngineListenerError(err: unknown): void {
  log.warn('engine.listener_error', 'An engine output listener threw; the engine keeps running', undefined, err);
}

/** Splits a chunk of engine output into non-empty lines (workers may batch several). */
export function splitLines(chunk: string): string[] {
  return chunk
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** Browser transport: the Stockfish.js build runs as a classic Web Worker speaking UCI over postMessage. */
export function createWorkerTransport(url: string | URL): UciTransport {
  const worker = new Worker(url);
  const lines = createEmitter<string>();
  const errors = createEmitter<Error>();

  worker.addEventListener('message', (ev: MessageEvent) => {
    if (typeof ev.data !== 'string') return;
    for (const line of splitLines(ev.data)) lines.emit(line);
  });
  worker.addEventListener('error', (ev: ErrorEvent) => {
    // Location matters for diagnosis: a 404 on the script and a WASM trap look alike otherwise.
    const where = ev.filename ? ` (${ev.filename}${ev.lineno ? `:${ev.lineno}` : ''})` : '';
    errors.emit(new Error(`Engine worker failed: ${ev.message || 'unknown error'}${where}`, { cause: ev.error }));
  });
  worker.addEventListener('messageerror', () => {
    errors.emit(new Error('Engine worker sent a message that could not be read'));
  });

  return {
    send: (cmd) => worker.postMessage(cmd),
    onLine: (cb) => lines.add(cb),
    onError: (cb) => errors.add(cb),
    terminate: () => {
      worker.terminate();
      lines.clear();
      errors.clear();
    },
  };
}
