import { Chess } from 'chess.js';

export interface BoardPosition {
  fen: string;
  /** Squares of the move that led here; absent at the start position. */
  from?: string;
  to?: string;
}

/**
 * Replays SAN moves from the start position. Index 0 is the start, index n is
 * the position after ply n. Stops at the first illegal move rather than
 * throwing, so one corrupt PGN cannot take down the review screen.
 */
export function buildPositions(sanMoves: readonly string[]): BoardPosition[] {
  const chess = new Chess();
  const positions: BoardPosition[] = [{ fen: chess.fen() }];
  for (const san of sanMoves) {
    try {
      const move = chess.move(san);
      positions.push({ fen: chess.fen(), from: move.from, to: move.to });
    } catch {
      break;
    }
  }
  return positions;
}
