import { LABEL_THRESHOLDS } from '@/core/constants';
import type { MoveLabel } from '@/core/types';

/**
 * Labels a move from the mover's win-probability loss (0..1).
 * Playing the engine's own choice is 'best' regardless of depth noise in the loss.
 */
export function labelMove(winProbLoss: number, playedUci: string, bestMoveUci?: string): MoveLabel {
  if (bestMoveUci !== undefined && playedUci === bestMoveUci) return 'best';
  if (winProbLoss >= LABEL_THRESHOLDS.blunder) return 'blunder';
  if (winProbLoss >= LABEL_THRESHOLDS.mistake) return 'mistake';
  if (winProbLoss >= LABEL_THRESHOLDS.inaccuracy) return 'inaccuracy';
  return 'good';
}
