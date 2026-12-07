// In-memory and console sinks. The persistent IndexedDB sink lives in idbSink.ts.

import type { LogEntry, LogLevel } from '@/core/types';
import type { LogSink } from './logger';

/** Keeps the last N entries and notifies listeners: the live feed for the log screen. */
export class MemorySink implements LogSink {
  private readonly entries: LogEntry[] = [];
  private readonly listeners = new Set<(entry: LogEntry) => void>();

  constructor(private readonly capacity = 1000) {}

  write(entry: LogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.capacity) this.entries.shift();
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // Listener bugs stay in the UI; logging continues.
      }
    }
  }

  /** Oldest first. */
  snapshot(): LogEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries.length = 0;
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

const CONSOLE_METHOD: Record<LogLevel, 'debug' | 'info' | 'warn' | 'error'> = {
  debug: 'debug',
  info: 'info',
  warn: 'warn',
  error: 'error',
};

/** Mirrors entries to the browser console as `[scope] event: message`, with data and error attached. */
export class ConsoleSink implements LogSink {
  constructor(private readonly minLevel: LogLevel = 'debug') {}

  write(entry: LogEntry): void {
    const rank = { debug: 10, info: 20, warn: 30, error: 40 };
    if (rank[entry.level] < rank[this.minLevel]) return;
    const extras: unknown[] = [];
    if (entry.data) extras.push(entry.data);
    if (entry.error) extras.push(entry.error);
    console[CONSOLE_METHOD[entry.level]](`[${entry.scope}] ${entry.event}: ${entry.message}`, ...extras);
  }
}
