// Startup for logging: attaches sinks, records an environment snapshot,
// captures uncaught errors, and returns the LogReader the UI reads from.

import type { LogQuery, LogReader } from '@/core/contracts';
import type { LogEntry, LogScope } from '@/core/types';
import { configureLogging, getLogger, sessionId } from './logger';
import { IdbLogSink, LogDB } from './idbSink';
import { ConsoleSink, MemorySink } from './sinks';

declare const __APP_VERSION__: string;

export function environmentSnapshot(): Record<string, unknown> {
  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined;
  return {
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    userAgent: nav?.userAgent,
    language: nav?.language,
    online: nav?.onLine,
    hardwareConcurrency: nav?.hardwareConcurrency,
    deviceMemoryGb: nav?.deviceMemory,
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    origin: globalThis.location?.origin,
    path: globalThis.location?.pathname,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** Logs uncaught errors and unhandled promise rejections. */
function captureGlobalErrors(): void {
  if (typeof window === 'undefined') return;
  const log = getLogger('app');
  window.addEventListener('error', (e) => {
    log.error('app.uncaught_error', e.message || 'Uncaught error', { source: e.filename, line: e.lineno, col: e.colno }, e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    log.error('app.unhandled_rejection', 'Unhandled promise rejection', undefined, e.reason);
  });
}

/**
 * Debug entries are stored only for these scopes: they explain sync failures.
 * Engine and queue debug lines (several per game) stay in the live view, so a
 * large analysis run cannot push sync history out of the 5,000-entry store.
 */
const PERSISTED_DEBUG_SCOPES = new Set<LogScope>(['http', 'import.lichess', 'import.chesscom', 'sync']);

export function shouldPersist(entry: LogEntry): boolean {
  return entry.level !== 'debug' || PERSISTED_DEBUG_SCOPES.has(entry.scope);
}

export interface LoggingHandle {
  reader: LogReader;
  /** Writes buffered entries now (for tests and before unload). */
  flush(): Promise<void>;
}

export function startLogging(opts: { dbName?: string; consoleLevel?: 'debug' | 'info' | 'warn' | 'error' } = {}): LoggingHandle {
  const idb = new IdbLogSink(new LogDB(opts.dbName), { accept: shouldPersist });
  const memory = new MemorySink();
  // Dev builds show everything in the console; production shows warnings and errors.
  const consoleLevel = opts.consoleLevel ?? (import.meta.env.DEV ? 'debug' : 'warn');
  configureLogging({ sinks: [memory, idb, new ConsoleSink(consoleLevel)] });
  captureGlobalErrors();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => void idb.flush());
  }

  getLogger('app').info('app.start', 'App started', environmentSnapshot());

  const reader: LogReader = {
    sessionId: sessionId(),
    query: (q?: LogQuery) => idb.query(q),
    subscribe: (listener: (entry: LogEntry) => void) => memory.subscribe(listener),
    clear: async () => {
      memory.clear();
      await idb.clear();
    },
    exportJson: async (q?: LogQuery) => {
      const entries = await idb.query({ limit: 5000, ...q });
      const report = {
        exportedAt: new Date().toISOString(),
        session: sessionId(),
        environment: environmentSnapshot(),
        count: entries.length,
        entries: [...entries].reverse(), // oldest first reads like a story
      };
      return JSON.stringify(report, null, 2);
    },
  };
  return { reader, flush: () => idb.flush() };
}
