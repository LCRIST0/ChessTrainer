// Persists log entries in their own IndexedDB database, so the log survives
// reloads and a failed sync can be inspected afterwards. Writes are batched,
// and the store is capped so it never grows without bound.

import Dexie, { type Table } from 'dexie';
import type { LogQuery } from '@/core/contracts';
import type { LogEntry } from '@/core/types';
import type { LogSink } from './logger';

export const LOG_DB_NAME = 'chesstrainer-logs';
/** Kept entries; the oldest beyond this are deleted after a flush. */
export const LOG_CAP = 5000;

export class LogDB extends Dexie {
  entries!: Table<LogEntry, number>;

  constructor(name: string = LOG_DB_NAME) {
    super(name);
    this.version(1).stores({ entries: '++id, at, level, scope, session' });
  }
}

export class IdbLogSink implements LogSink {
  private buffer: LogEntry[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> = Promise.resolve();

  constructor(
    readonly db: LogDB,
    private readonly opts: { flushMs?: number; cap?: number; accept?: (entry: LogEntry) => boolean } = {},
  ) {}

  write(entry: LogEntry): void {
    if (this.opts.accept && !this.opts.accept(entry)) return;
    this.buffer.push(entry);
    // Errors flush at once: the tab may be about to crash or close.
    if (entry.level === 'error') {
      void this.flush();
      return;
    }
    this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs ?? 500);
  }

  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.buffer;
    this.buffer = [];
    if (batch.length === 0) return this.flushing;
    this.flushing = this.flushing.then(() => this.persist(batch)).catch((err: unknown) => {
      // Storage can fail (private mode, quota). The console sink still has the entries.
      console.warn('[app] log.persist_failed: could not store log entries', err);
    });
    return this.flushing;
  }

  private async persist(batch: LogEntry[]): Promise<void> {
    await this.db.entries.bulkAdd(batch.map(({ id: _id, ...rest }) => rest));
    const cap = this.opts.cap ?? LOG_CAP;
    const count = await this.db.entries.count();
    if (count > cap * 1.1) {
      const excess = count - cap;
      const oldIds = await this.db.entries.orderBy('id').limit(excess).primaryKeys();
      await this.db.entries.bulkDelete(oldIds);
    }
  }

  async query(q: LogQuery = {}): Promise<LogEntry[]> {
    await this.flush();
    const limit = q.limit ?? 500;
    const text = q.text?.trim().toLowerCase();
    let col = this.db.entries.orderBy('id').reverse();
    col = col.filter((e) => {
      if (q.session && e.session !== q.session) return false;
      if (q.since !== undefined && e.at < q.since) return false;
      if (q.levels && q.levels.length > 0 && !q.levels.includes(e.level)) return false;
      if (q.scopes && q.scopes.length > 0 && !q.scopes.includes(e.scope)) return false;
      if (text) {
        const hay = `${e.event} ${e.message} ${e.data ? JSON.stringify(e.data) : ''} ${e.error ? e.error.message : ''}`;
        if (!hay.toLowerCase().includes(text)) return false;
      }
      return true;
    });
    return col.limit(limit).toArray();
  }

  async clear(): Promise<void> {
    this.buffer = [];
    await this.flushing;
    await this.db.entries.clear();
  }
}
