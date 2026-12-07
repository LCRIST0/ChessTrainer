/**
 * Per-move accuracy from the mover's win probability before and after the move
 * (0..1 inputs, converted to percent), using Lichess's fitted curve:
 *   103.1668 · exp(−0.04354 · (before% − after%)) − 3.1669, clamped to 0..100.
 * A move that improves the mover's chances scores 100.
 */
export function moveAccuracy(winProbBefore: number, winProbAfter: number): number {
  const drop = (winProbBefore - winProbAfter) * 100;
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

/**
 * Game accuracy as the arithmetic mean of per-move accuracies.
 * Simplification: Lichess blends a volatility-weighted mean with a harmonic mean;
 * we use the plain mean, so numbers run somewhat higher than Lichess's for games
 * with a few big errors and are not directly comparable to them.
 * A game with no moves by the player returns 100 (nothing was lost).
 */
export function gameAccuracy(moveAccuracies: readonly number[]): number {
  if (moveAccuracies.length === 0) return 100;
  return moveAccuracies.reduce((sum, a) => sum + a, 0) / moveAccuracies.length;
}
