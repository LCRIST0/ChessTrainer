// In-memory LogReader + LogSink for demo mode and UI tests. Mirrors the
// persistent reader's behavior (newest first, every LogQuery field, export
// shape) so the log screen behaves the same on mocks and real services.

import type { LogQuery, LogReader } from '@/core/contracts';
import type { LogEntry } from '@/core/types';
import { environmentSnapshot, type LogSink } from '@/log';
import { matchesLogQuery } from '../lib/logs';

const DEFAULT_LIMIT = 500;
const EXPORT_LIMIT = 5000;

export class MockLogStore implements LogSink, LogReader {
  /** Oldest first, like insertion order in IndexedDB. */
  private entries: LogEntry[] = [];
  private nextId = 1;
  private readonly listeners = new Set<(entry: LogEntry) => void>();

  constructor(readonly sessionId: string) {}

  /** Adds historical entries without notifying live listeners. */
  seed(entries: readonly LogEntry[]): void {
    for (const e of entries) this.entries.push({ ...e, id: this.nextId++ });
  }

  write(entry: LogEntry): void {
    const stored = { ...entry, id: this.nextId++ };
    this.entries.push(stored);
    for (const listener of this.listeners) {
      try {
        listener(stored);
      } catch {
        // A broken listener must not stop logging.
      }
    }
  }

  async query(q: LogQuery = {}): Promise<LogEntry[]> {
    const limit = q.limit ?? DEFAULT_LIMIT;
    const out: LogEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
      const e = this.entries[i]!;
      if (matchesLogQuery(e, q)) out.push(e);
    }
    return out;
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async clear(): Promise<void> {
    this.entries = [];
  }

  async exportJson(q?: LogQuery): Promise<string> {
    const entries = await this.query({ limit: EXPORT_LIMIT, ...q });
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        session: this.sessionId,
        environment: { ...environmentSnapshot(), demo: true },
        count: entries.length,
        entries: [...entries].reverse(),
      },
      null,
      2,
    );
  }
}
