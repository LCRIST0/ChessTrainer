import type { LogEntry } from '@/core/types';
import { DAY_MS } from '@/core/constants';
import {
  DEFAULT_LOG_FILTERS,
  errorChain,
  exportedCount,
  formatLogTime,
  logExportFileName,
  matchesLogQuery,
  parseLogFilters,
  serializeLogFilters,
  siteLogLink,
  toLogQuery,
} from '../lib/logs';
import { MockLogStore } from '../mocks/mockLogs';
import { buildDemoLog } from '../mocks/logFixtures';

const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
  at: 1_000,
  session: 's1',
  level: 'info',
  scope: 'sync',
  event: 'sync.started',
  message: 'Sync started',
  ...over,
});

describe('log filters <-> URL', () => {
  it('defaults to info/warn/error, all scopes, this session', () => {
    expect(parseLogFilters('')).toEqual(DEFAULT_LOG_FILTERS);
    expect(serializeLogFilters(DEFAULT_LOG_FILTERS)).toBe('');
  });

  it('round-trips levels, scopes, text and session with readable commas', () => {
    const f = parseLogFilters('?level=error,warn&scope=import.chesscom&q=failed%20to&session=all');
    expect(f).toEqual({ levels: ['warn', 'error'], scopes: ['import.chesscom'], text: 'failed to', sessionOnly: false });
    expect(serializeLogFilters(f)).toBe('?level=warn,error&scope=import.chesscom&q=failed%20to&session=all');
    expect(parseLogFilters('?level=warn%2Cerror').levels).toEqual(['warn', 'error']);
  });

  it('ignores unknown values and keeps an explicit empty level list', () => {
    expect(parseLogFilters('?level=loud,error&scope=nope').levels).toEqual(['error']);
    expect(parseLogFilters('?scope=nope').scopes).toEqual([]);
    expect(parseLogFilters('?level=').levels).toEqual([]);
    expect(serializeLogFilters({ ...DEFAULT_LOG_FILTERS, levels: [] })).toBe('?level=');
  });

  it('builds a LogQuery', () => {
    expect(toLogQuery({ levels: ['error'], scopes: ['sync'], text: '  x ', sessionOnly: true }, 'S', 500)).toEqual({
      levels: ['error'],
      scopes: ['sync'],
      text: 'x',
      session: 'S',
      limit: 500,
    });
    expect(toLogQuery({ ...DEFAULT_LOG_FILTERS, sessionOnly: false }, 'S')).not.toHaveProperty('session');
  });

  it('links a failed site to its warnings and errors', () => {
    expect(siteLogLink('chesscom')).toBe('/log?scope=import.chesscom,sync,http&level=warn,error');
    const parsed = parseLogFilters(siteLogLink('lichess').split('?')[1]!);
    expect([...parsed.scopes].sort()).toEqual(['http', 'import.lichess', 'sync']);
    expect(parsed).toMatchObject({
      levels: ['warn', 'error'],
      sessionOnly: true,
    });
  });
});

describe('log helpers', () => {
  it('matches every query field, including error messages in text', () => {
    const e = entry({ level: 'error', scope: 'import.chesscom', data: { url: 'https://api.chess.com/x' }, error: { name: 'TypeError', message: 'Failed to fetch' } });
    expect(matchesLogQuery(e, { levels: ['error'], scopes: ['import.chesscom'], session: 's1', since: 1_000 })).toBe(true);
    expect(matchesLogQuery(e, { since: 1_001 })).toBe(false);
    expect(matchesLogQuery(e, { session: 's2' })).toBe(false);
    expect(matchesLogQuery(e, { text: 'API.CHESS' })).toBe(true);
    expect(matchesLogQuery(e, { text: 'failed to fetch' })).toBe(true);
    expect(matchesLogQuery(e, { levels: [] })).toBe(true);
    expect(matchesLogQuery(e, { levels: [] }, true)).toBe(false);
  });

  it('formats times and export names in local time', () => {
    const at = new Date(2026, 11, 7, 9, 5, 3, 7).getTime();
    expect(formatLogTime(at)).toBe('09:05:03.007');
    expect(logExportFileName(at)).toBe('chesstrainer-log-20261207-0905.json');
  });

  it('walks the error cause chain and counts exports', () => {
    const chain = errorChain({ name: 'Error', message: 'outer', cause: { name: 'TypeError', message: 'inner' } });
    expect(chain.map((e) => e.message)).toEqual(['outer', 'inner']);
    expect(exportedCount('{"count":3,"entries":[]}')).toBe(3);
    expect(exportedCount('{"entries":[1,2]}')).toBe(2);
    expect(exportedCount('nope')).toBeUndefined();
  });
});

describe('MockLogStore', () => {
  const now = new Date(2026, 11, 7, 12, 0).getTime();
  const seeded = () => {
    const store = new MockLogStore('cur');
    store.seed(buildDemoLog(now, 'cur'));
    return store;
  };

  it('seeds one session telling the Chess.com failure story', async () => {
    const store = seeded();
    const session = await store.query({ session: 'cur', limit: 100 });
    expect(session.length).toBeGreaterThanOrEqual(24);
    expect(session.every((e, i) => i === 0 || e.at <= session[i - 1]!.at)).toBe(true); // newest first
    const chesscom = await store.query({ session: 'cur', scopes: ['import.chesscom'], levels: ['warn', 'error'] });
    expect(chesscom.map((e) => e.event)).toEqual(['http.failed', 'http.retry', 'http.retry']);
    expect(chesscom[0]!.data).toMatchObject({ hint: 'cors_or_network', attempt: 3 });
    const [failed] = await store.query({ text: 'sync.site_failed' });
    expect(failed!.error?.cause).toMatchObject({ name: 'TypeError', message: 'Failed to fetch' });
    expect((await store.query({ text: 'engine.ready' })).length).toBe(1);
    expect((await store.query({ text: 'queue.drained' })).length).toBe(1);
  });

  it('honors limit, since and session, and exports oldest first', async () => {
    const store = seeded();
    expect((await store.query({ limit: 3 })).length).toBe(3);
    expect((await store.query({ since: now - DAY_MS / 2 })).every((e) => e.session === 'cur')).toBe(true);
    expect((await store.query({ session: 'other' })).length).toBe(0);
    const report = JSON.parse(await store.exportJson({ session: 'cur', levels: ['error'] })) as {
      session: string;
      count: number;
      entries: LogEntry[];
      environment: Record<string, unknown>;
    };
    expect(report.session).toBe('cur');
    expect(report.count).toBe(2);
    expect(report.entries.map((e) => e.event)).toEqual(['http.failed', 'sync.site_failed']);
    expect(report.environment).toHaveProperty('demo', true);
  });

  it('notifies subscribers of writes, not seeds, and clears', async () => {
    const store = seeded();
    const seen: string[] = [];
    const off = store.subscribe((e) => seen.push(e.event));
    store.write(entry({ session: 'cur', event: 'ui.x' }));
    off();
    store.write(entry({ session: 'cur', event: 'ui.y' }));
    expect(seen).toEqual(['ui.x']);
    expect((await store.query({ limit: 1 }))[0]).toMatchObject({ event: 'ui.y' });
    await store.clear();
    expect(await store.query()).toEqual([]);
  });
});
