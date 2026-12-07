// Product rules from the spec. Change only with the lead's approval.

/** Analyzed window: games from the last N days... */
export const WINDOW_DAYS = 90;
/** ...capped at this many eligible games in total (all time controls), newest first. */
export const WINDOW_CAP = 100;
/**
 * Skip games where the player's own rating was below this share of their current
 * rating in the same site and time control (500 now → games played below 250).
 * Those games show an older, much weaker player and would skew patterns and bot targets.
 */
export const MIN_SELF_RATING_RATIO = 0.5;
/** Skip games where the two players were this many points apart or more, either way. */
export const MAX_RATING_GAP = 600;
/** Below this many games in the window, patterns are "low confidence". */
export const LOW_CONFIDENCE_GAMES = 30;
/** A pattern needs this many occurrences to become a drill or bot target. */
export const MIN_PATTERN_OCCURRENCES = 3;

/**
 * Mistake thresholds on win-probability loss (0..1 scale, side that moved).
 * Defaults modeled on Lichess's winning-chances thresholds; tune once in Phase 1,
 * then keep fixed so labels stay comparable over time.
 */
export const LABEL_THRESHOLDS = {
  inaccuracy: 0.05,
  mistake: 0.1,
  blunder: 0.15,
} as const;

/** Engine depths for the two-pass analysis. */
export const SHALLOW_DEPTH = 10;
export const DEEP_DEPTH = 14;
/** A shallow-pass swing at least this large gets a deep re-check. */
export const DEEP_RECHECK_SWING = 0.05;

export const DAY_MS = 24 * 60 * 60 * 1000;
