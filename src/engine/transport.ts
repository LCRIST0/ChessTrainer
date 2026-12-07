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

/** Fans one source out to many listeners; listener errors must not break the channel. */
export function createEmitter<T>() {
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
          console.error('engine listener failed', err);
        }
      }
    },
    clear(): void {
      listeners.clear();
    },
  };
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
    errors.emit(new Error(`Engine worker failed: ${ev.message || 'unknown error'}`));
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
