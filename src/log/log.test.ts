import { configureLogging, getLogger, resetLogging, sanitize, toErrorInfo } from './logger';
import { IdbLogSink, LogDB } from './idbSink';
import { MemorySink } from './sinks';
import { shouldPersist } from './setup';

let dbCounter = 0;
const freshDb = () => new LogDB(`logs-test-${++dbCounter}`);

describe('logger', () => {
  afterEach(() => resetLogging());

  it('buffers entries logged before configuration and flushes them in order', () => {
    const log = getLogger('sync');
    log.info('sync.started', 'early 1');
    log.warn('sync.slow', 'early 2');
    const memory = new MemorySink();
    configureLogging({ sinks: [memory] });
    log.info('sync.finished', 'late');
    expect(memory.snapshot().map((e) => e.message)).toEqual(['early 1', 'early 2', 'late']);
  });

  it('records scope, event, data, error with cause and status', () => {
    const memory = new MemorySink();
    configureLogging({ sinks: [memory] });
    const cause = new TypeError('Failed to fetch');
    const err = Object.assign(new Error('Chess.com: network error', { cause }), { status: 0 });
    getLogger('import.chesscom').error('http.network_error', 'Request failed', { url: 'https://x/y', attempt: 2 }, err);
    const [e] = memory.snapshot();
    expect(e).toMatchObject({
      scope: 'import.chesscom',
      level: 'error',
      event: 'http.network_error',
      data: { url: 'https://x/y', attempt: 2 },
      error: { name: 'Error', message: 'Chess.com: network error', status: 0, cause: { name: 'TypeError', message: 'Failed to fetch' } },
    });
  });

  it('respects the minimum level and survives a throwing sink', () => {
    const memory = new MemorySink();
    configureLogging({ sinks: [{ write: () => { throw new Error('sink down'); } }, memory], minLevel: 'info' });
    const log = getLogger('engine');
    log.debug('engine.noise', 'hidden');
    log.info('engine.ready', 'shown');
    expect(memory.snapshot().map((e) => e.event)).toEqual(['engine.ready']);
  });

  it('time() logs the elapsed ms', () => {
    const memory = new MemorySink();
    configureLogging({ sinks: [memory] });
    const done = getLogger('analyzer').time('analyzer.game_done', 'Game analyzed', { gameId: 'g1' });
    const ms = done({ plies: 40 });
    expect(memory.snapshot()[0]).toMatchObject({ data: { gameId: 'g1', plies: 40, ms } });
  });

  it('sanitize cuts long strings and arrays, drops functions, handles cycles', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const out = sanitize({ long: 'x'.repeat(5000), list: Array.from({ length: 60 }, (_, i) => i), fn: () => 1, cyclic });
    expect((out.long as string).length).toBeLessThan(2100);
    expect((out.list as unknown[]).length).toBe(51);
    expect(out).not.toHaveProperty('fn');
    expect((out.cyclic as Record<string, unknown>).self).toBe('[…]');
    expect(toErrorInfo('plain')).toEqual({ name: 'NonError', message: 'plain' });
  });
});

describe('IdbLogSink', () => {
  afterEach(() => resetLogging());

  it('persists entries and filters by level, scope, text and session', async () => {
    const sink = new IdbLogSink(freshDb(), { flushMs: 5 });
    configureLogging({ sinks: [sink] });
    getLogger('import.lichess').info('http.response', 'Lichess 200', { status: 200 });
    getLogger('import.chesscom').error('http.network_error', 'Chess.com failed', { url: 'https://api.chess.com/pub/player/a/games/2026/11' });
    getLogger('queue').debug('queue.tick', 'tick');
    await sink.flush();

    expect((await sink.query()).map((e) => e.event)).toEqual(['queue.tick', 'http.network_error', 'http.response']);
    expect((await sink.query({ levels: ['error'] })).map((e) => e.scope)).toEqual(['import.chesscom']);
    expect((await sink.query({ scopes: ['import.lichess'] })).length).toBe(1);
    expect((await sink.query({ text: '2026/11' })).length).toBe(1);
    expect((await sink.query({ session: 'other' })).length).toBe(0);
  });

  it('caps the store by deleting the oldest entries', async () => {
    const sink = new IdbLogSink(freshDb(), { flushMs: 5, cap: 10 });
    configureLogging({ sinks: [sink] });
    const log = getLogger('app');
    for (let i = 0; i < 25; i++) log.info('app.tick', `tick ${i}`);
    await sink.flush();
    const all = await sink.query({ limit: 100 });
    expect(all.length).toBe(10);
    expect(all[0]!.message).toBe('tick 24');
  });

  it('clear() empties the store', async () => {
    const sink = new IdbLogSink(freshDb(), { flushMs: 5 });
    configureLogging({ sinks: [sink] });
    getLogger('app').info('app.tick', 'x');
    await sink.flush();
    await sink.clear();
    expect(await sink.query()).toEqual([]);
  });
});

describe('shouldPersist', () => {
  const entry = (level: 'debug' | 'info', scope: 'http' | 'queue' | 'engine' | 'sync') =>
    ({ at: 0, session: 's', level, scope, event: 'e', message: 'm' }) as const;

  it('stores all info+ and only sync-related debug', () => {
    expect(shouldPersist(entry('info', 'queue'))).toBe(true);
    expect(shouldPersist(entry('debug', 'http'))).toBe(true);
    expect(shouldPersist(entry('debug', 'sync'))).toBe(true);
    expect(shouldPersist(entry('debug', 'queue'))).toBe(false);
    expect(shouldPersist(entry('debug', 'engine'))).toBe(false);
  });
});
