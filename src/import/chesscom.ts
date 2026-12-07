import { Chess } from 'chess.js';
import type { FetchOptions, GameSource } from '@/core/contracts';
import type { Color, Game, Result, TimeClass } from '@/core/types';
import { getLogger } from '@/log';
import { type FetchFn, type HttpClient, type HttpOptions, ImportError, createHttpClient, request, throwIfAborted } from './http';

const log = getLogger('import.chesscom');
const LABEL = 'Chess.com';
const API = 'https://api.chess.com/pub/player';

interface ChessComPlayer {
  username?: string;
  rating?: number;
  result?: string;
}

/** Subset of a game in a Chess.com monthly archive. Everything optional: be defensive. */
export interface ChessComGameJson {
  url?: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  rated?: boolean;
  time_class?: string;
  rules?: string;
  uuid?: string;
  initial_setup?: string;
  white?: ChessComPlayer;
  black?: ChessComPlayer;
}

/** Why a game was not imported; counted per month in the log. */
export type ChessComSkipReason =
  | 'invalid'
  | 'variant'
  | 'customStart'
  | 'incomplete'
  | 'notPlayer'
  | 'pgnParseFailed'
  | 'noMoves'
  | 'noId'
  | 'old';

const DRAW_CODES = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

const TIME_CLASSES: Record<string, TimeClass> = {
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  daily: 'correspondence',
};

const START_EPD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

export class ChessComSource implements GameSource {
  readonly site = 'chesscom' as const;
  private readonly http: HttpClient;

  constructor(fetchFn: FetchFn = (...args) => globalThis.fetch(...args), http: HttpOptions = {}) {
    this.http = createHttpClient(fetchFn, http);
  }

  async fetchGames(username: string, opts: FetchOptions = {}): Promise<Game[]> {
    const { since, signal, onGame } = opts;
    const shown = username.trim();
    const user = shown.toLowerCase();
    const done = log.time('chesscom.fetch_done', `Downloaded Chess.com games for ${user}.`, { username: user });

    const index = await this.getJson<{ archives?: unknown }>(
      `${API}/${encodeURIComponent(user)}/games/archives`,
      `load the archive list for ${shown}`,
      signal,
      shown,
    );
    const all = Array.isArray(index.archives) ? index.archives : [];
    const months = selectArchives(all, since);
    log.info('chesscom.archives_loaded', `Chess.com lists ${all.length} months of games; ${months.length} to download.`, {
      username: user,
      months: all.length,
      selected: months.map(monthLabel),
    });

    const games: Game[] = [];
    // Sequential on purpose: Chess.com rate-limits parallel requests.
    for (const monthUrl of months) {
      throwIfAborted(signal);
      const month = monthLabel(monthUrl);
      const monthDone = log.time('chesscom.month_done', `Downloaded Chess.com games for ${month}.`, { month });
      const archive = await this.getJson<{ games?: unknown }>(monthUrl, `load games for ${month}`, signal);
      const list = Array.isArray(archive.games) ? (archive.games as ChessComGameJson[]) : [];
      const skipped = emptySkips();
      let kept = 0;
      for (const raw of list) {
        const mapped = classifyChessComGame(raw, username);
        if (!mapped.game) {
          skipped[mapped.skip]++;
          if (mapped.skip === 'pgnParseFailed') {
            log.warn('chesscom.pgn_parse_failed', 'Skipped a Chess.com game whose PGN could not be read.', {
              url: raw.url,
            });
          }
          continue;
        }
        if (since !== undefined && mapped.game.playedAt <= since) {
          skipped.old++;
          continue;
        }
        kept++;
        games.push(mapped.game);
        onGame?.(mapped.game);
      }
      monthDone({ kept, skipped });
    }
    done({ games: games.length });
    return games;
  }

  private async getJson<T>(url: string, step: string, signal?: AbortSignal, username?: string): Promise<T> {
    const res = await request(this.http, {
      site: 'chesscom',
      url,
      init: { headers: { Accept: 'application/json' }, signal },
      step,
      ...(username !== undefined ? { username } : {}),
    });
    try {
      return (await res.json()) as T;
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new ImportError(`${LABEL}: could not ${step} (malformed response).`, undefined, { cause: err });
    }
  }
}

function emptySkips(): Record<ChessComSkipReason, number> {
  return {
    invalid: 0,
    variant: 0,
    customStart: 0,
    incomplete: 0,
    notPlayer: 0,
    pgnParseFailed: 0,
    noMoves: 0,
    noId: 0,
    old: 0,
  };
}

/** "…/games/2026/11" -> "2026/11"; anything else is shown as-is. */
export function monthLabel(url: string): string {
  const m = /\/(\d{4})\/(\d{2})\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : url;
}

/**
 * Keeps archive URLs (…/games/YYYY/MM) for months that can hold games ending
 * after `since`, oldest first.
 */
export function selectArchives(urls: unknown[], since?: number): string[] {
  const minKey = since === undefined ? undefined : monthKey(new Date(since));
  return urls
    .filter((u): u is string => typeof u === 'string')
    .map((url) => {
      const m = /\/(\d{4})\/(\d{2})\/?$/.exec(url);
      return m ? { url, key: Number(m[1]) * 100 + Number(m[2]) } : undefined;
    })
    .filter((a): a is { url: string; key: number } => a !== undefined)
    .filter((a) => minKey === undefined || a.key >= minKey)
    .sort((a, b) => a.key - b.key)
    .map((a) => a.url);
}

/** Archives are bucketed by UTC month of the game's end. */
function monthKey(d: Date): number {
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}

/** Returns undefined for games we do not import (variants, custom starts, no moves). */
export function mapChessComGame(raw: ChessComGameJson, username: string): Game | undefined {
  return classifyChessComGame(raw, username).game;
}

export type ChessComMapping = { game: Game; skip?: undefined } | { game?: undefined; skip: ChessComSkipReason };

/** Maps a game, or names why it is skipped. */
export function classifyChessComGame(raw: ChessComGameJson, username: string): ChessComMapping {
  if (!raw || typeof raw !== 'object') return { skip: 'invalid' };
  if (raw.rules !== 'chess') return { skip: 'variant' };
  if (raw.initial_setup && epd(raw.initial_setup) !== START_EPD) return { skip: 'customStart' };
  if (typeof raw.end_time !== 'number' || !raw.pgn) return { skip: 'incomplete' };

  const target = username.trim().toLowerCase();
  let playerColor: Color;
  if (raw.white?.username?.toLowerCase() === target) playerColor = 'white';
  else if (raw.black?.username?.toLowerCase() === target) playerColor = 'black';
  else return { skip: 'notPlayer' };
  const me = raw[playerColor];
  const opp = raw[playerColor === 'white' ? 'black' : 'white'];

  const sanMoves = parseSanMoves(raw.pgn);
  if (!sanMoves) return { skip: 'pgnParseFailed' };
  if (sanMoves.length === 0) return { skip: 'noMoves' };

  const siteGameId = raw.uuid ?? lastSegment(raw.url);
  if (!siteGameId) return { skip: 'noId' };

  const game: Game = {
    id: `chesscom:${siteGameId}`,
    site: 'chesscom',
    siteGameId,
    url: raw.url ?? '',
    username: me?.username ?? username,
    playedAt: raw.end_time * 1000,
    timeClass: toTimeClass(raw),
    timeControl: raw.time_control ?? '-',
    rated: raw.rated ?? false,
    playerColor,
    result: toResult(me?.result),
    opponentName: opp?.username ?? 'Anonymous',
    pgn: raw.pgn,
    sanMoves,
  };
  if (me?.rating !== undefined) game.playerRating = me.rating;
  if (opp?.rating !== undefined) game.opponentRating = opp.rating;
  const clocks = parseClocks(raw.pgn);
  if (clocks.length > 0) game.clocksMs = clocks.slice(0, sanMoves.length);
  return { game };
}

export function toResult(code: string | undefined): Result {
  if (code === 'win') return 'win';
  if (code && DRAW_CODES.has(code)) return 'draw';
  return 'loss';
}

function parseSanMoves(pgn: string): string[] | undefined {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    return chess.history();
  } catch {
    return undefined; // One corrupt PGN should not fail the whole import.
  }
}

/** Remaining clock per ply from `{[%clk h:mm:ss(.s)]}` comments, in ms. */
export function parseClocks(pgn: string): number[] {
  const out: number[] = [];
  for (const m of pgn.matchAll(/\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/g)) {
    const ms = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
    out.push(Math.round(ms));
  }
  return out;
}

function toTimeClass(raw: ChessComGameJson): TimeClass {
  const mapped = raw.time_class ? TIME_CLASSES[raw.time_class] : undefined;
  if (mapped) return mapped;
  return raw.time_control?.includes('/') ? 'correspondence' : 'rapid';
}

function lastSegment(url?: string): string | undefined {
  return url?.split('/').filter(Boolean).pop();
}

function epd(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}
