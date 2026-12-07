import type { LogEntry } from '@/core/types';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { instantSleep, jsonResponse, scriptedFetch, type FetchStep } from './__fixtures__/fakeFetch';
import { ImportError, abortableSleep, createHttpClient, request, type HttpOptions } from './http';

const URL_ = 'https://api.chess.com/pub/player/lcrist0/games/archives';
const STEP = 'load the archive list for lcrist0';

let sink: MemorySink;
beforeEach(() => {
  resetLogging(); // drop entries buffered by earlier tests
  sink = new MemorySink();
  configureLogging({ sinks: [sink] });
});
afterEach(() => resetLogging());

const events = (name: string): LogEntry[] => sink.snapshot().filter((e) => e.event === name);

function setup(steps: FetchStep[], opts: HttpOptions = {}) {
  const fake = scriptedFetch(steps);
  const timer = instantSleep();
  const client = createHttpClient(fake.fetch, {
    sleep: timer.sleep,
    random: () => 0.5,
    isOnline: () => true,
    ...opts,
  });
  return { client, calls: fake.calls, waits: timer.waits };
}

const call = (client: ReturnType<typeof setup>['client'], extra: { signal?: AbortSignal; username?: string } = {}) =>
  request(client, {
    site: 'chesscom',
    url: URL_,
    step: STEP,
    init: { signal: extra.signal },
    ...(extra.username ? { username: extra.username } : {}),
  });

describe('request() retries', () => {
  it('retries a CORS-style rejection, then succeeds', async () => {
    const { client, calls, waits } = setup([new TypeError('Failed to fetch'), () => jsonResponse({ ok: 1 })]);
    const res = await call(client);
    expect(await res.json()).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([1125]); // 1000 + 0.5 * 250 jitter

    expect(events('http.request').map((e) => e.data)).toEqual([
      { site: 'chesscom', url: URL_, attempt: 1 },
      { site: 'chesscom', url: URL_, attempt: 2 },
    ]);
    expect(events('http.retry')).toEqual([
      expect.objectContaining({
        level: 'warn',
        scope: 'http',
        data: { site: 'chesscom', url: URL_, attempt: 1, reason: 'cors_or_network', waitMs: 1125 },
      }),
    ]);
    expect(events('http.response')[0]).toMatchObject({
      level: 'debug',
      data: { site: 'chesscom', url: URL_, status: 200, attempt: 2, ms: expect.any(Number) },
    });
    expect(events('http.failed')).toHaveLength(0);
  });

  it('gives up after 3 attempts with a step-named message and logs http.failed', async () => {
    const original = new TypeError('Failed to fetch');
    const { client, calls, waits } = setup([original]);
    const err = await call(client).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ImportError);
    expect((err as Error).message).toBe(
      'Chess.com: could not load the archive list for lcrist0 (blocked by the browser or offline) after 3 attempts.',
    );
    expect((err as Error).cause).toBe(original);
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1125, 3125]);

    const [failed] = events('http.failed');
    expect(failed).toMatchObject({
      level: 'error',
      scope: 'http',
      data: { site: 'chesscom', url: URL_, attempts: 3, online: true, hint: 'cors_or_network', ms: expect.any(Number) },
      error: { name: 'ImportError', cause: { name: 'TypeError', message: 'Failed to fetch' } },
    });
  });

  it('names the HTTP status when 5xx persists', async () => {
    const { client } = setup([() => new Response('', { status: 503 })]);
    await expect(
      request(client, {
        site: 'chesscom',
        url: 'https://api.chess.com/pub/player/lcrist0/games/2026/11',
        step: 'load games for 2026/11',
      }),
    ).rejects.toMatchObject({
      message: 'Chess.com: could not load games for 2026/11 (HTTP 503) after 3 attempts.',
      status: 503,
    });
    expect(events('http.failed')[0]?.data).toMatchObject({ hint: 'http_503', attempts: 3 });
    expect(events('http.retry').map((e) => e.data?.reason)).toEqual(['http_503', 'http_503']);
  });

  it('reports offline rejections as offline', async () => {
    const { client } = setup([new TypeError('Failed to fetch')], { isOnline: () => false });
    await expect(call(client)).rejects.toThrow(
      'Chess.com: could not load the archive list for lcrist0 (you appear to be offline) after 3 attempts.',
    );
    expect(events('http.failed')[0]?.data).toMatchObject({ online: false, hint: 'offline' });
  });

  it('does not retry 404 and reports a missing user', async () => {
    const { client, calls, waits } = setup([() => new Response('', { status: 404 })]);
    await expect(call(client, { username: 'Nobody' })).rejects.toMatchObject({
      message: 'Chess.com: user "Nobody" not found.',
      status: 404,
    });
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(events('http.retry')).toHaveLength(0);
    expect(events('http.failed')[0]?.data).toMatchObject({ attempts: 1, hint: 'http_404' });
  });

  it('does not retry other 4xx and names the step', async () => {
    const { client, calls } = setup([() => new Response('', { status: 403 })]);
    await expect(call(client)).rejects.toThrow('Chess.com: could not load the archive list for lcrist0 (HTTP 403).');
    expect(calls).toHaveLength(1);
  });

  it('honors a numeric Retry-After on 429, capped at 30 s', async () => {
    const limited = (after: string) => () => new Response('', { status: 429, headers: { 'Retry-After': after } });
    const { client, waits } = setup([limited('7'), limited('120'), () => jsonResponse({})]);
    await call(client);
    expect(waits).toEqual([7000, 30000]);
    expect(events('http.retry').map((e) => e.data?.reason)).toEqual(['http_429', 'http_429']);
  });

  it('falls back to the normal backoff for 429 without Retry-After and explains when exhausted', async () => {
    const { client, waits } = setup([() => new Response('', { status: 429 })]);
    await expect(call(client)).rejects.toThrow(
      'Chess.com: could not load the archive list for lcrist0 (too many requests, HTTP 429) after 3 attempts. Wait a minute and sync again.',
    );
    expect(waits).toEqual([1125, 3125]);
  });

  it('stops at once when aborted during the wait', async () => {
    const ctrl = new AbortController();
    const fake = scriptedFetch([new TypeError('Failed to fetch')]);
    const client = createHttpClient(fake.fetch, {
      // Real timer-based sleep; the abort lands while it waits.
      sleep: (ms, signal) => {
        setTimeout(() => ctrl.abort(), 5);
        return abortableSleep(ms, signal);
      },
      isOnline: () => true,
    });
    const started = Date.now();
    await expect(call(client, { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(900);
    expect(fake.calls).toHaveLength(1);
    expect(events('http.failed')).toHaveLength(0);
  });

  it('passes an abort during fetch straight through, without retrying', async () => {
    const { client, calls } = setup([new DOMException('Aborted', 'AbortError')]);
    await expect(call(client)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
    expect(events('http.retry')).toHaveLength(0);
  });
});

describe('abortableSleep', () => {
  it('rejects immediately on an already-aborted signal', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(abortableSleep(10_000, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
