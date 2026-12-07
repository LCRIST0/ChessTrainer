// Product rules shared by storage (which games enter the window) and the UI
// (why a game was not analyzed). Pure functions; owned by the lead.

import { DAY_MS, MIN_OPPONENT_RATING_RATIO, WINDOW_DAYS } from './constants';
import type { Game } from './types';

export type ExclusionReason = 'too_old' | 'weak_opponent' | 'unrated';

/** Why a game can never enter the analyzed window, or undefined if it can. */
export function exclusionReason(game: Game, now: number): ExclusionReason | undefined {
  if (game.playedAt < now - WINDOW_DAYS * DAY_MS) return 'too_old';
  // Unrated opponents include Lichess AI and anonymous players: not comparable.
  if (game.playerRating === undefined || game.opponentRating === undefined) return 'unrated';
  if (game.opponentRating < game.playerRating * MIN_OPPONENT_RATING_RATIO) return 'weak_opponent';
  return undefined;
}

export function isEligible(game: Game, now: number): boolean {
  return exclusionReason(game, now) === undefined;
}

export const EXCLUSION_TEXT: Record<ExclusionReason, string> = {
  too_old: `Older than ${WINDOW_DAYS} days`,
  weak_opponent: 'Opponent below half your rating',
  unrated: 'Opponent has no rating',
};
