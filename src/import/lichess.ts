import type { FetchOptions, GameSource } from '@/core/contracts';
import type { Color, Game, Result, TimeClass } from '@/core/types';
import { type FetchFn, ImportError, httpError, request } from './http';
import { readNdjson } from './ndjson';

const LABEL = 'Lichess';
const API = 'https://lichess.org/api/games/user';

/** Subset of the Lichess game export JSON we rely on. Everything optional: be defensive. */
interface LichessPlayer {
  user?: { name?: string; id?: string };
  rating?: number;
  aiLevel?: number;
}

export interface LichessGameJson {
  id?: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  status?: string;
  createdAt?: number;
  lastMoveAt?: number;
  players?: { white?: LichessPlayer; black?: LichessPlayer };
  winner?: Color;
  moves?: string;
  clocks?: number[];
  clock?: { initial?: number; increment?: number };
  daysPerMove?: number;
  pgn?: string;
}

const SPEEDS: Record<string, TimeClass> = {
  ultraBullet: 'bullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  correspondence: 'correspondence',
};

/** Games that never really started carry no result worth learning from. */
const UNPLAYED_STATUSES = new Set(['created', 'started', 'aborted', 'noStart']);

export class LichessSource implements GameSource {
  readonly site = 'lichess' as const;

  constructor(private readonly fetchFn: FetchFn = (...args) => globalThis.fetch(...args)) {}

  async fetchGames(username: string, opts: FetchOptions = {}): Promise<Game[]> {
    const { since, signal, onGame } = opts;
    const params = new URLSearchParams({
      moves: 'true',
      clocks: 'true',
      pgnInJson: 'true',
      opening: 'false',
      // Engine evaluation always runs on the user's device; never import Lichess evals.
      evals: 'false',
    });
    if (since !== undefined) params.set('since', String(since));
    const url = `${API}/${encodeURIComponent(username)}?${params.toString()}`;

    const res = await request(this.fetchFn, LABEL, url, {
      headers: { Accept: 'application/x-ndjson' },
      signal,
    });
    if (!res.ok) throw httpError(LABEL, username, res.status);
    if (!res.body) throw new ImportError(`${LABEL}: empty response.`);

    const games: Game[] = [];
    try {
      for await (const raw of readNdjson(res.body, signal)) {
        const game = mapLichessGame(raw as LichessGameJson, username);
        // `since` on the API is inclusive and keyed on game start; filter on end time, exclusive.
        if (!game || (since !== undefined && game.playedAt <= since)) continue;
        games.push(game);
        onGame?.(game);
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new ImportError(`${LABEL}: malformed response (${err.message}).`);
      }
      throw err;
    }
    return games;
  }
}

/** Returns undefined for games we do not import (variants, no moves, user not found). */
export function mapLichessGame(raw: LichessGameJson, username: string): Game | undefined {
  if (!raw || typeof raw !== 'object' || !raw.id) return undefined;
  if ((raw.variant ?? 'standard') !== 'standard') return undefined;
  if (raw.status && UNPLAYED_STATUSES.has(raw.status)) return undefined;

  const sanMoves = (raw.moves ?? '').split(' ').filter(Boolean);
  if (sanMoves.length === 0) return undefined;

  const playerColor = findColor(raw, username);
  if (!playerColor) return undefined;
  const opponentColor: Color = playerColor === 'white' ? 'black' : 'white';
  const me = raw.players?.[playerColor];
  const opp = raw.players?.[opponentColor];

  const playedAt = raw.lastMoveAt ?? raw.createdAt;
  if (playedAt === undefined) return undefined;

  const game: Game = {
    id: `lichess:${raw.id}`,
    site: 'lichess',
    siteGameId: raw.id,
    url: `https://lichess.org/${raw.id}`,
    username: me?.user?.name ?? username,
    playedAt,
    timeClass: toTimeClass(raw),
    timeControl: toTimeControl(raw),
    rated: raw.rated ?? false,
    playerColor,
    result: toResult(raw.winner, playerColor),
    opponentName: opponentName(opp),
    pgn: raw.pgn ?? '',
    sanMoves,
  };
  if (me?.rating !== undefined) game.playerRating = me.rating;
  if (opp?.rating !== undefined) game.opponentRating = opp.rating;
  if (Array.isArray(raw.clocks) && raw.clocks.length > 0) {
    // Centiseconds -> ms; one entry per ply.
    game.clocksMs = raw.clocks.slice(0, sanMoves.length).map((cs) => cs * 10);
  }
  return game;
}

function findColor(raw: LichessGameJson, username: string): Color | undefined {
  const target = username.toLowerCase();
  const matches = (p?: LichessPlayer) =>
    p?.user?.name?.toLowerCase() === target || p?.user?.id?.toLowerCase() === target;
  if (matches(raw.players?.white)) return 'white';
  if (matches(raw.players?.black)) return 'black';
  return undefined;
}

/** No winner on a finished game means a draw. */
function toResult(winner: Color | undefined, playerColor: Color): Result {
  if (!winner) return 'draw';
  return winner === playerColor ? 'win' : 'loss';
}

function opponentName(p?: LichessPlayer): string {
  if (p?.user?.name) return p.user.name;
  if (p?.aiLevel !== undefined) return `AI level ${p.aiLevel}`;
  return 'Anonymous';
}

function toTimeClass(raw: LichessGameJson): TimeClass {
  const mapped = raw.speed ? SPEEDS[raw.speed] : undefined;
  if (mapped) return mapped;
  if (!raw.clock) return 'correspondence';
  // Lichess's own speed formula: estimated seconds = initial + 40 * increment.
  const est = (raw.clock.initial ?? 0) + 40 * (raw.clock.increment ?? 0);
  if (est < 180) return 'bullet';
  if (est < 480) return 'blitz';
  if (est < 1500) return 'rapid';
  return 'classical';
}

function toTimeControl(raw: LichessGameJson): string {
  if (raw.clock) return `${raw.clock.initial ?? 0}+${raw.clock.increment ?? 0}`;
  // Same shape Chess.com uses for daily games, so both sites read alike.
  if (raw.daysPerMove) return `1/${raw.daysPerMove * 86400}`;
  return '-';
}
