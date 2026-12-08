import { DAY_MS } from '@/core/constants';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import {
  EXPLORER_CACHE_FRESH_DAYS,
  EXPLORER_URL,
  ExplorerError,
  TOKEN_STORAGE_KEY,
  createExplorerClient,
  explorerCacheKey,
  parseExplorerResponse,
  ratingGroups,
  speedsFor,
  type ExplorerCache,
  type ExplorerCacheEntry,
} from './explorer';
import { instantSleep, jsonResponse, scriptedFetch, type FetchStep } from './__fixtures__/fakeFetch';
import slav from './__fixtures__/explorer-slav.json';

const FEN = 'rnbqkbnr/pp2pppp/2p5/3P4/3P4/8/PP2PPPP/RNBQKBNR b KQkq - 0 3';
const T0 = Date.UTC(2026, 11, 8);

class MemoryCache implements ExplorerCache {
  readonly rows = new Map<string, ExplorerCacheEntry>();
  async get(key: string) {
    return this.rows.get(key);
  }
  async put(entry: ExplorerCacheEntry) {
    this.rows.set(entry.key, entry);
  }
}

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, v);
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
}

let sink: MemorySink;
let clock: number;

beforeEach(() => {
  resetLogging();
  sink = new MemorySink();
  configureLogging({ sinks: [sink] });
  clock = T0;
});
afterEach(() => resetLogging());

function setup(steps: FetchStep[], opts: { token?: string | null; cache?: MemoryCache } = {}) {
  const { fetch, calls } = scriptedFetch(steps);
  const storage = new MemoryStorage();
  if (opts.token !== null) storage.setItem(TOKEN_STORAGE_KEY, opts.token ?? 'lip_secret');
  const cache = opts.cache ?? new MemoryCache();
  const client = createExplorerClient({
    cache,
    fetch,
    storage,
    now: () => clock,
    http: { sleep: instantSleep().sleep, random: () => 0, isOnline: () => true },
  });
  return { client, calls, cache, storage };
}

const events = () => sink.snapshot().map((e) => `${e.level}:${e.event}`);

describe('explorer parameters', () => {
  it('maps a rating to its group and the next one up', () => {
    expect(ratingGroups(450)).toEqual([0, 1000]);
    expect(ratingGroups(999)).toEqual([0, 1000]);
    expect(ratingGroups(1000)).toEqual([1000, 1200]);
    expect(ratingGroups(1350)).toEqual([1200, 1400]);
    expect(ratingGroups(2150)).toEqual([2000, 2200]);
    expect(ratingGroups(2300)).toEqual([2200, 2500]);
    expect(ratingGroups(2700)).toEqual([2500]);
    expect(ratingGroups(Number.NaN)).toEqual([0, 1000]);
  });

  it('maps time classes to explorer speeds', () => {
    expect(speedsFor('bullet')).toEqual(['bullet']);
    expect(speedsFor('blitz')).toEqual(['blitz']);
    expect(speedsFor('rapid')).toEqual(['rapid']);
    expect(speedsFor('classical')).toEqual(['classical']);
    expect(speedsFor('correspondence')).toEqual(['correspondence']);
    expect(speedsFor(undefined)).toEqual([]);
  });

  it('keys the cache by position (without move counters), ratings and speeds', () => {
    expect(explorerCacheKey(FEN, [1200, 1400], ['blitz'])).toBe(
      'rnbqkbnr/pp2pppp/2p5/3P4/3P4/8/PP2PPPP/RNBQKBNR b KQkq -|1200,1400|blitz',
    );
    expect(explorerCacheKey(FEN.replace('0 3', '4 9'), [2500], [])).toBe(
      'rnbqkbnr/pp2pppp/2p5/3P4/3P4/8/PP2PPPP/RNBQKBNR b KQkq -|2500|all',
    );
  });

  it('parses the documented response, most played first', () => {
    const parsed = parseExplorerResponse(slav);
    expect(parsed?.totalGames).toBe(5061745 + 492487 + 4458129);
    expect(parsed?.moves.map((m) => m.san)).toEqual(['cxd5', 'Qxd5', 'Nf6']);
    expect(parsed?.moves[0]).toEqual({
      san: 'cxd5',
      uci: 'c6d5',
      white: 4517660,
      draws: 450366,
      black: 4016728,
      games: 4517660 + 450366 + 4016728,
      averageRating: 1806,
    });
    expect(parseExplorerResponse({ error: 'x' })).toBeUndefined();
    expect(parseExplorerResponse(null)).toBeUndefined();
  });
});

describe('explorer client', () => {
  it('sends the token as a bearer header with the documented parameters', async () => {
    const { client, calls, cache } = setup([() => jsonResponse(slav)]);
    const r = await client.query({ fen: FEN, rating: 1350, timeClass: 'rapid' });
    expect(r).toMatchObject({ fromCache: false, fetchedAt: T0, totalGames: 10012361 });
    expect(r.moves).toHaveLength(3);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe(EXPLORER_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      variant: 'standard',
      fen: FEN,
      moves: '12',
      topGames: '0',
      recentGames: '0',
      ratings: '1200,1400',
      speeds: 'rapid',
    });
    expect(new Headers(calls[0]!.init?.headers).get('Authorization')).toBe('Bearer lip_secret');
    expect(cache.rows.size).toBe(1);
    expect(events()).toContain('debug:explorer.request');
    expect(events()).toContain('debug:explorer.response');
    // The token never reaches the log.
    expect(JSON.stringify(sink.snapshot())).not.toContain('lip_secret');
  });

  it('omits speeds when no time class is given', async () => {
    const { client, calls } = setup([() => jsonResponse(slav)]);
    await client.query({ fen: FEN, rating: 2600 });
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.has('speeds')).toBe(false);
    expect(url.searchParams.get('ratings')).toBe('2500');
  });

  it('answers from the cache while fresh, and asks again once stale', async () => {
    const { client, calls } = setup([() => jsonResponse(slav)]);
    await client.query({ fen: FEN, rating: 1500, timeClass: 'blitz' });
    clock = T0 + (EXPLORER_CACHE_FRESH_DAYS - 1) * DAY_MS;
    const hit = await client.query({ fen: FEN.replace('0 3', '1 7'), rating: 1500, timeClass: 'blitz' });
    expect(hit).toMatchObject({ fromCache: true, fetchedAt: T0 });
    expect(calls).toHaveLength(1);
    // Other rating groups or speeds are other questions.
    await client.query({ fen: FEN, rating: 1500, timeClass: 'rapid' });
    expect(calls).toHaveLength(2);
    clock = T0 + EXPLORER_CACHE_FRESH_DAYS * DAY_MS;
    const refreshed = await client.query({ fen: FEN, rating: 1500, timeClass: 'blitz' });
    expect(refreshed).toMatchObject({ fromCache: false, fetchedAt: clock });
    expect(calls).toHaveLength(3);
  });

  it('returns a stale cached answer when the explorer is unreachable', async () => {
    const cache = new MemoryCache();
    const first = setup([() => jsonResponse(slav)], { cache });
    await first.client.query({ fen: FEN, rating: 1500 });
    clock = T0 + 60 * DAY_MS;
    const { client, calls } = setup([new TypeError('Failed to fetch')], { cache });
    const r = await client.query({ fen: FEN, rating: 1500 });
    expect(r).toMatchObject({ fromCache: true, fetchedAt: T0 });
    expect(calls).toHaveLength(3); // retried like every other request
    expect(events()).toContain('warn:explorer.stale_cache');
    expect(events()).not.toContain('error:explorer.failed');
    expect(events()).not.toContain('error:http.failed');
  });

  it('fails readably when unreachable with nothing cached, after retrying 5xx', async () => {
    const { client, calls } = setup([new Response('down', { status: 502 })]);
    const err = await client.query({ fen: FEN, rating: 1500 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExplorerError);
    expect((err as ExplorerError).message).toBe('Opening explorer is unreachable (offline or down)');
    expect((err as ExplorerError).code).toBe('unreachable');
    expect(calls).toHaveLength(3);
    const failed = sink.snapshot().find((e) => e.event === 'explorer.failed');
    expect(failed).toMatchObject({ level: 'error', scope: 'import.lichess', error: { name: 'ExplorerError' } });
  });

  it('reports a rejected token on 401 without retrying, even with a stale cache', async () => {
    const cache = new MemoryCache();
    await setup([() => jsonResponse(slav)], { cache }).client.query({ fen: FEN, rating: 1500 });
    clock = T0 + 60 * DAY_MS;
    const { client, calls } = setup([new Response('unauthorized', { status: 401 })], { cache });
    await expect(client.query({ fen: FEN, rating: 1500 })).rejects.toThrow('Lichess rejected the token');
    expect(calls).toHaveLength(1);
  });

  it('asks for a token when none is stored, without calling the network', async () => {
    const { client, calls } = setup([() => jsonResponse(slav)], { token: null });
    expect(client.hasToken()).toBe(false);
    await expect(client.query({ fen: FEN, rating: 1500 })).rejects.toThrow('No Lichess token: add one in Connect');
    expect(calls).toHaveLength(0);
  });

  it('stores, trims and removes the token in local storage', () => {
    const { client, storage } = setup([], { token: null });
    client.setToken('  lip_abc  ');
    expect(client.hasToken()).toBe(true);
    expect(storage.getItem(TOKEN_STORAGE_KEY)).toBe('lip_abc');
    client.setToken(null);
    expect(client.hasToken()).toBe(false);
    expect(storage.getItem(TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('keeps the token in memory when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => undefined,
    };
    const client = createExplorerClient({ cache: new MemoryCache(), storage: broken, fetch: scriptedFetch([]).fetch });
    expect(client.hasToken()).toBe(false);
    client.setToken('lip_x');
    expect(client.hasToken()).toBe(true);
    expect(events()).toContain('warn:explorer.token_not_saved');
  });

  it('tests a token with one explorer call', async () => {
    const ok = setup([() => jsonResponse(slav)], { token: null });
    expect(await ok.client.testToken('lip_good')).toBe(true);
    expect(new Headers(ok.calls[0]!.init?.headers).get('Authorization')).toBe('Bearer lip_good');
    expect(ok.client.hasToken()).toBe(false); // testing does not store it

    const bad = setup([new Response('forbidden', { status: 403 })]);
    expect(await bad.client.testToken('lip_bad')).toBe(false);
    expect(bad.calls).toHaveLength(1);

    const down = setup([new TypeError('Failed to fetch')]);
    await expect(down.client.testToken('lip_x')).rejects.toThrow('unreachable');
  });

  it('passes aborts through', async () => {
    const { client } = setup([() => jsonResponse(slav)]);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(client.query({ fen: FEN, rating: 1500 }, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
