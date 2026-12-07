// Structured logger. Modules call getLogger(scope) at module level; the app
// attaches sinks once at startup with configureLogging(). Until then entries
// wait in a small buffer, so nothing logged during startup is lost.

import type { LogEntry, LogErrorInfo, LogLevel, LogScope } from '@/core/types';

export interface LogSink {
  write(entry: LogEntry): void;
}

export interface Logger {
  readonly scope: LogScope;
  debug(event: string, message: string, data?: Record<string, unknown>): void;
  info(event: string, message: string, data?: Record<string, unknown>): void;
  warn(event: string, message: string, data?: Record<string, unknown>, error?: unknown): void;
  error(event: string, message: string, data?: Record<string, unknown>, error?: unknown): void;
  /**
   * Starts a timer. Call the returned function to log `event` at info level
   * with `ms` added to the data.
   */
  time(event: string, message: string, data?: Record<string, unknown>): (extra?: Record<string, unknown>) => number;
}

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_STRING = 2000;
const MAX_PENDING = 500;

interface State {
  sinks: LogSink[];
  minLevel: LogLevel;
  session: string;
  configured: boolean;
  pending: LogEntry[];
}

const state: State = {
  sinks: [],
  minLevel: 'debug',
  session: newSessionId(),
  configured: false,
  pending: [],
};

function newSessionId(): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-${rnd}`;
}

export function sessionId(): string {
  return state.session;
}

export interface LoggingConfig {
  sinks: LogSink[];
  minLevel?: LogLevel;
}

/** Attaches sinks and flushes anything logged before this call. */
export function configureLogging(config: LoggingConfig): void {
  state.sinks = config.sinks;
  state.minLevel = config.minLevel ?? 'debug';
  state.configured = true;
  const pending = state.pending;
  state.pending = [];
  for (const entry of pending) dispatch(entry);
}

/** Test helper: detach all sinks and start a fresh session. */
export function resetLogging(): void {
  state.sinks = [];
  state.minLevel = 'debug';
  state.configured = false;
  state.pending = [];
  state.session = newSessionId();
}

function dispatch(entry: LogEntry): void {
  if (LEVEL_RANK[entry.level] < LEVEL_RANK[state.minLevel]) return;
  for (const sink of state.sinks) {
    try {
      sink.write(entry);
    } catch {
      // A broken sink must never break the app; the console sink still reports.
    }
  }
}

function emit(entry: LogEntry): void {
  if (!state.configured) {
    if (state.pending.length < MAX_PENDING) state.pending.push(entry);
    return;
  }
  dispatch(entry);
}

/** Converts anything thrown into JSON-safe error info, following `cause`. */
export function toErrorInfo(err: unknown, depth = 0): LogErrorInfo {
  if (err instanceof Error || (typeof err === 'object' && err !== null && 'message' in err)) {
    const e = err as Error & { status?: unknown; cause?: unknown };
    const info: LogErrorInfo = {
      name: typeof e.name === 'string' ? e.name : 'Error',
      message: truncate(String(e.message)),
    };
    if (typeof e.stack === 'string') info.stack = truncate(e.stack);
    if (typeof e.status === 'number') info.status = e.status;
    if (e.cause !== undefined && depth < 3) info.cause = toErrorInfo(e.cause, depth + 1);
    return info;
  }
  return { name: 'NonError', message: truncate(String(err)) };
}

function truncate(s: string): string {
  return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}… (${s.length} chars)` : s;
}

/** Keeps data JSON-safe and small: long strings cut, errors converted, functions dropped. */
export function sanitize(data: Record<string, unknown>): Record<string, unknown> {
  const seen = new WeakSet<object>();
  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'string') return truncate(v);
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'function' || typeof v === 'symbol' || v === undefined) return undefined;
    if (v instanceof Error) return toErrorInfo(v);
    if (typeof v === 'object') {
      if (seen.has(v) || depth > 4) return '[…]';
      seen.add(v);
      if (Array.isArray(v)) {
        const items = v.slice(0, 50).map((x) => walk(x, depth + 1));
        return v.length > 50 ? [...items, `… ${v.length - 50} more`] : items;
      }
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const w = walk(x, depth + 1);
        if (w !== undefined) out[k] = w;
      }
      return out;
    }
    return String(v);
  };
  return walk(data, 0) as Record<string, unknown>;
}

const loggers = new Map<LogScope, Logger>();

export function getLogger(scope: LogScope): Logger {
  const existing = loggers.get(scope);
  if (existing) return existing;

  const log = (level: LogLevel, event: string, message: string, data?: Record<string, unknown>, error?: unknown) => {
    const entry: LogEntry = { at: Date.now(), session: state.session, level, scope, event, message };
    if (data && Object.keys(data).length > 0) entry.data = sanitize(data);
    if (error !== undefined) entry.error = toErrorInfo(error);
    emit(entry);
  };

  const logger: Logger = {
    scope,
    debug: (event, message, data) => log('debug', event, message, data),
    info: (event, message, data) => log('info', event, message, data),
    warn: (event, message, data, error) => log('warn', event, message, data, error),
    error: (event, message, data, error) => log('error', event, message, data, error),
    time: (event, message, data) => {
      const start = performance.now();
      return (extra) => {
        const ms = Math.round(performance.now() - start);
        log('info', event, message, { ...data, ...extra, ms });
        return ms;
      };
    },
  };
  loggers.set(scope, logger);
  return logger;
}
