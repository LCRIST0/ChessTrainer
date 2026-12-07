import type { PhaseClassifier } from '@/core/contracts';

const PIECE_VALUES: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };
/** Both sides together; the start position has 62. E.g. R+B+N each (22) is an endgame, Q+R each (28) is not. */
export const ENDGAME_MATERIAL = 26;
/** Every move up to this ply counts as opening even without a named-opening match. */
export const MIN_OPENING_PLY = 20;

/** Sum of non-pawn, non-king material of both sides, from the FEN's board field. */
export function nonPawnMaterial(fen: string): number {
  const board = fen.trim().split(/\s+/)[0] ?? '';
  let total = 0;
  for (const ch of board) total += PIECE_VALUES[ch.toLowerCase()] ?? 0;
  return total;
}

/**
 * Phase rule, checked in this order:
 * 1. endgame    — total non-pawn material of both sides ≤ 26 (N/B = 3, R = 5, Q = 9);
 *                 material decides first because early mass trades are endgames too.
 * 2. opening    — ply ≤ max(openingPly ?? 0, 20): still in named theory, or within the
 *                 first 10 moves when the opening book match is short or missing.
 * 3. middlegame — everything else.
 * The analyzer passes the position *before* the move and the move's 1-based ply,
 * so a move is classified by the phase in which it was chosen.
 */
export const classifyPhase: PhaseClassifier = (fen, ply, openingPly) => {
  if (nonPawnMaterial(fen) <= ENDGAME_MATERIAL) return 'endgame';
  if (ply <= Math.max(openingPly ?? 0, MIN_OPENING_PLY)) return 'opening';
  return 'middlegame';
};
