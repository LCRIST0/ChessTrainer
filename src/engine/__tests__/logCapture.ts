import type { LogEntry } from '@/core/types';
import { configureLogging, MemorySink, resetLogging } from '@/log';

/**
 * Captures log entries for one describe block. resetLogging() runs first too,
 * so entries buffered by earlier, unconfigured tests are not flushed in.
 */
export function captureLogs(): { entries: (event?: string) => LogEntry[]; one: (event: string) => LogEntry } {
  let sink = new MemorySink(5000);
  beforeEach(() => {
    resetLogging();
    sink = new MemorySink(5000);
    configureLogging({ sinks: [sink] });
  });
  afterEach(() => resetLogging());
  const entries = (event?: string) => sink.snapshot().filter((e) => event === undefined || e.event === event);
  const one = (event: string) => {
    const found = entries(event);
    expect(found, `expected exactly one ${event}`).toHaveLength(1);
    return found[0]!;
  };
  return { entries, one };
}
