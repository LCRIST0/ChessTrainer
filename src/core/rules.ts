// Product rules shared by storage (which games enter the window) and the UI
// (why a game was not analyzed). Pure functions; owned by the lead.

import { DAY_MS, MAX_RATING_GAP, MIN_SELF_RATING_RATIO, WINDOW_DAYS } from './constants';
import type { Game } from './types';

export type ExclusionReason = 'too_old' | 'unrated' | 'below_own_level' | 'rating_gap';

/**
 * Ratings are only comparable inside one pool: the same site and time control
 * (a 500 Chess.com rapid player can be 900 in Lichess blitz).
 */
export function poolKey(game: Pick<Game, 'site' | 'timeClass'>): string {
  return `${game.site}:${game.timeClass}`;
}

/** Current rating per pool: the player's rating in the newest game of that pool. */
export type CurrentRatings = ReadonlyMap<string, number>;

/** Builds CurrentRatings from games sorted newest first. */
export function currentRatingsFrom(gamesNewestFirst: Iterable<Game>): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of gamesNewestFirst) {
    if (g.playerRating === undefined) continue;
    const key = poolKey(g);
    if (!out.has(key)) out.set(key, g.playerRating);
  }
  return out;
}

/** Why a game can never enter the analyzed window, or undefined if it can. */
export function exclusionReason(game: Game, now: number, current?: CurrentRatings): ExclusionReason | undefined {
  if (game.playedAt < now - WINDOW_DAYS * DAY_MS) return 'too_old';
  // Unrated games include Lichess AI and anonymous players: not comparable.
  if (game.playerRating === undefined || game.opponentRating === undefined) return 'unrated';
  const latest = current?.get(poolKey(game));
  if (latest !== undefined && game.playerRating < latest * MIN_SELF_RATING_RATIO) return 'below_own_level';
  if (Math.abs(game.opponentRating - game.playerRating) >= MAX_RATING_GAP) return 'rating_gap';
  return undefined;
}

export function isEligible(game: Game, now: number, current?: CurrentRatings): boolean {
  return exclusionReason(game, now, current) === undefined;
}

export const EXCLUSION_TEXT: Record<ExclusionReason, string> = {
  too_old: `Older than ${WINDOW_DAYS} days`,
  unrated: 'A player has no rating',
  below_own_level: 'Your rating then was below half your current rating',
  rating_gap: `Rating gap of ${MAX_RATING_GAP}+ points`,
};
