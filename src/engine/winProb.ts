import type { Color, PositionEval } from '@/core/types';
import { sideToMove } from './uci';

/** Lichess's logistic fit of centipawns to winning chances. */
const CP_COEFFICIENT = 0.00368208;
/** Beyond this the curve is flat; clamping keeps huge material scores from dominating. */
const CP_CLAMP = 1000;

export function cpToWinProb(cp: number): number {
  const clamped = Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cp));
  return 1 / (1 + Math.exp(-CP_COEFFICIENT * clamped));
}

/** Win probability for White (0..1). */
export function winProbWhite(ev: Pick<PositionEval, 'fen' | 'cp' | 'mate'>): number {
  if (ev.mate !== undefined) {
    // mate 0: the side to move is already checkmated, so the other side has won.
    if (ev.mate === 0) return sideToMove(ev.fen) === 'white' ? 0 : 1;
    return ev.mate > 0 ? 1 : 0;
  }
  return cpToWinProb(ev.cp ?? 0);
}

/** Win probability (0..1) for the given color. */
export function winProbFor(ev: Pick<PositionEval, 'fen' | 'cp' | 'mate'>, color: Color): number {
  const white = winProbWhite(ev);
  return color === 'white' ? white : 1 - white;
}
