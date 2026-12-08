// Lichess opening explorer client (lichess games database).
// API: https://github.com/lichess-org/api/blob/master/doc/specs/tags/openingexplorer/lichess.yaml
// (linked from https://github.com/lichess-org/lila-openingexplorer#api).

import { DAY_MS } from '@/core/constants';
import type { ExplorerClient, ExplorerMove, ExplorerQuery, ExplorerResult } from '@/core/contracts';
import type { TimeClass } from '@/core/types';
import { getLogger } from '@/log';
import { ImportError, createHttpClient, isAbortError, request, type FetchFn, type HttpOptions } from './http';

const log = getLogger('import.lichess');

export const EXPLORER_URL = 'https://explorer.lichess.org/lichess';
export const TOKEN_STORAGE_KEY = 'chesstrainer.lichessToken';
/** Explorer numbers move slowly (monthly database updates): a month-old answer is still good. */
export const EXPLORER_CACHE_FRESH_DAYS = 30;
export const EXPLORER_MOVES = 12;

/**
 * Rating groups accepted by `ratings`; each spans from its value to the next
 * (0 = 0..999, 1000 = 1000..1199, ..., 2500 = 2500+).
 */
export const EXPLORER_RATING_GROUPS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500] as const;

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const EXPLORER_ERRORS = {
  no_token: 'No Lichess token: add one in Connect',
  token_rejected: 'Lichess rejected the token',
  unreachable: 'Opening explorer is unreachable (offline or down)',
  bad_request: 'The opening explorer could not read this position',
} as const;

export type ExplorerErrorCode = keyof typeof EXPLORER_ERRORS;

/** Error with a message fit to show the user as-is; `code` is for the UI to branch on. */
export class ExplorerError extends Error {
  constructor(
    readonly code: ExplorerErrorCode,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(EXPLORER_ERRORS[code], options);
    this.name = 'ExplorerError';
  }
}

/** The user's group and the next one up: opponents at the user's level and slightly above. */
export function ratingGroups(rating: number): number[] {
  const r = Number.isFinite(rating) ? rating : 0;
  let i = 0;
  while (i + 1 < EXPLORER_RATING_GROUPS.length && EXPLORER_RATING_GROUPS[i + 1]! <= r) i++;
  return EXPLORER_RATING_GROUPS.slice(i, i + 2);
}

/** Explorer `speeds` for a time class; empty means every speed. */
export function speedsFor(timeClass: TimeClass | undefined): string[] {
  // Our TimeClass names match the explorer's Speed enum one to one
  // (the explorer's ultraBullet has no counterpart in imported games).
  return timeClass ? [timeClass] : [];
}

/** FEN without the move counters, which do not change the explorer's answer. */
export function positionKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

export function explorerCacheKey(fen: string, ratings: readonly number[], speeds: readonly string[]): string {
  return `${positionKey(fen)}|${ratings.join(',')}|${speeds.length ? speeds.join(',') : 'all'}`;
}

export interface ExplorerCacheEntry {
  key: string;
  fetchedAt: number;
  moves: ExplorerMove[];
  totalGames: number;
}

/** Persistence for explorer answers (DexieExplorerCache in src/storage). */
export interface ExplorerCache {
  get(key: string): Promise<ExplorerCacheEntry | undefined>;
  put(entry: ExplorerCacheEntry): Promise<void>;
}

type TokenStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ExplorerClientOptions {
  cache: ExplorerCache;
  fetch?: FetchFn;
  http?: HttpOptions;
  /** Default: window.localStorage when available. */
  storage?: TokenStorage | null;
  now?: () => number;
  url?: string;
}

interface RawMove {
  uci?: unknown;
  san?: unknown;
  white?: unknown;
  draws?: unknown;
  black?: unknown;
  averageRating?: unknown;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Maps the explorer's JSON; undefined when the shape is not what the API documents. */
export function parseExplorerResponse(body: unknown): Pick<ExplorerResult, 'moves' | 'totalGames'> | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const raw = body as { white?: unknown; draws?: unknown; black?: unknown; moves?: unknown };
  if (!Array.isArray(raw.moves)) return undefined;
  const moves: ExplorerMove[] = [];
  for (const m of raw.moves as RawMove[]) {
    if (typeof m?.uci !== 'string' || typeof m.san !== 'string') continue;
    const white = num(m.white);
    const draws = num(m.draws);
    const black = num(m.black);
    const move: ExplorerMove = { san: m.san, uci: m.uci, white, draws, black, games: white + draws + black };
    if (typeof m.averageRating === 'number') move.averageRating = m.averageRating;
    moves.push(move);
  }
  moves.sort((a, b) => b.games - a.games);
  return { moves, totalGames: num(raw.white) + num(raw.draws) + num(raw.black) };
}

function defaultStorage(): TokenStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // Some privacy modes throw on access itself.
  }
}

export function createExplorerClient(opts: ExplorerClientOptions): ExplorerClient {
  const { cache } = opts;
  const http = createHttpClient(opts.fetch ?? ((input, init) => globalThis.fetch(input, init)), opts.http);
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const now = opts.now ?? Date.now;
  const baseUrl = opts.url ?? EXPLORER_URL;
  // Kept in memory too, so a token still works for this visit when storage is blocked.
  let memoryToken: string | null | undefined;

  const readToken = (): string | null => {
    if (memoryToken !== undefined) return memoryToken;
    try {
      memoryToken = storage?.getItem(TOKEN_STORAGE_KEY)?.trim() || null;
    } catch {
      memoryToken = null;
    }
    return memoryToken;
  };

  /** One explorer call; maps every failure to an ExplorerError (aborts pass through). */
  async function call(params: URLSearchParams, token: string, step: string, signal?: AbortSignal): Promise<unknown> {
    const url = `${baseUrl}?${params.toString()}`;
    let res: Response;
    try {
      res = await request(http, {
        site: 'lichess',
        url,
        step,
        // We log our own explorer.failed, or recover from the cache.
        failureLevel: 'warn',
        init: { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal },
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      const status = err instanceof ImportError ? err.status : undefined;
      if (status === 401 || status === 403) throw new ExplorerError('token_rejected', status, { cause: err });
      if (status === 400) throw new ExplorerError('bad_request', status, { cause: err });
      throw new ExplorerError('unreachable', status, { cause: err });
    }
    try {
      return await res.json();
    } catch (err) {
      if (isAbortError(err)) throw err;
      throw new ExplorerError('unreachable', res.status, { cause: err });
    }
  }

  return {
    hasToken: () => readToken() !== null,

    setToken(token: string | null): void {
      const value = token?.trim() || null;
      memoryToken = value;
      try {
        if (value === null) storage?.removeItem(TOKEN_STORAGE_KEY);
        else storage?.setItem(TOKEN_STORAGE_KEY, value);
      } catch (err) {
        log.warn('explorer.token_not_saved', 'The Lichess token could not be saved in this browser; it works until the page reloads.', undefined, err);
      }
    },

    async testToken(token: string): Promise<boolean> {
      const params = new URLSearchParams({ variant: 'standard', fen: START_FEN, moves: '1', topGames: '0', recentGames: '0' });
      try {
        await call(params, token.trim(), 'check the Lichess token');
        log.info('explorer.token_ok', 'The opening explorer accepted the Lichess token.');
        return true;
      } catch (err) {
        if (err instanceof ExplorerError && err.code === 'token_rejected') {
          log.warn('explorer.token_rejected', 'The opening explorer rejected the Lichess token.', { status: err.status });
          return false;
        }
        log.error('explorer.failed', 'Could not check the Lichess token.', undefined, err);
        throw err;
      }
    },

    async query(q: ExplorerQuery, signal?: AbortSignal): Promise<ExplorerResult> {
      const ratings = ratingGroups(q.rating);
      const speeds = speedsFor(q.timeClass);
      const key = explorerCacheKey(q.fen, ratings, speeds);
      const cached = await cache.get(key).catch((err: unknown) => {
        // A broken cache must not block the explorer itself.
        log.warn('explorer.cache_read_failed', 'Could not read the opening explorer cache.', undefined, err);
        return undefined;
      });
      if (cached && now() - cached.fetchedAt < EXPLORER_CACHE_FRESH_DAYS * DAY_MS) {
        log.debug('explorer.cache_hit', 'Opening explorer answer taken from the local cache.', { ageMs: now() - cached.fetchedAt });
        return { moves: cached.moves, totalGames: cached.totalGames, fromCache: true, fetchedAt: cached.fetchedAt };
      }

      const token = readToken();
      if (!token) {
        const err = new ExplorerError('no_token');
        log.error('explorer.failed', err.message, { reason: 'no_token' }, err);
        throw err;
      }

      const params = new URLSearchParams({ variant: 'standard', fen: q.fen, moves: String(EXPLORER_MOVES), topGames: '0', recentGames: '0' });
      params.set('ratings', ratings.join(','));
      if (speeds.length) params.set('speeds', speeds.join(','));
      const logData = { ratings: ratings.join(','), speeds: speeds.join(',') || 'all' };
      log.debug('explorer.request', 'Asking the opening explorer about a position.', logData);
      const started = http.clock();
      try {
        const body = await call(params, token, 'reach the opening explorer', signal);
        const parsed = parseExplorerResponse(body);
        if (!parsed) throw new ExplorerError('unreachable');
        const fetchedAt = now();
        log.debug('explorer.response', `The opening explorer listed ${parsed.moves.length} moves.`, {
          ...logData,
          moves: parsed.moves.length,
          games: parsed.totalGames,
          ms: Math.round(http.clock() - started),
        });
        await cache.put({ key, fetchedAt, ...parsed }).catch((err: unknown) => {
          log.warn('explorer.cache_write_failed', 'Could not save the opening explorer answer locally.', undefined, err);
        });
        return { ...parsed, fromCache: false, fetchedAt };
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (cached && err instanceof ExplorerError && err.code === 'unreachable') {
          log.warn('explorer.stale_cache', 'The opening explorer is unreachable; using an older saved answer.', {
            ...logData,
            ageDays: Math.floor((now() - cached.fetchedAt) / DAY_MS),
          });
          return { moves: cached.moves, totalGames: cached.totalGames, fromCache: true, fetchedAt: cached.fetchedAt };
        }
        log.error('explorer.failed', err instanceof Error ? err.message : 'Opening explorer request failed.', logData, err);
        throw err;
      }
    },
  };
}
