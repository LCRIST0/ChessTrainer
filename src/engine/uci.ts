import type { Color } from '@/core/types';

/** One parsed `info` line that carries a score. Scores are from the side to move, as UCI sends them. */
export interface UciInfo {
  depth: number;
  multipv: number;
  cp?: number;
  mate?: number;
  /** Set when the score is only a bound (aspiration window fail), not an exact value. */
  bound?: 'lower' | 'upper';
  pv: string[];
}

export interface UciBestMove {
  /** Undefined when the engine answers `bestmove (none)` (no legal moves). */
  bestmove?: string;
  ponder?: string;
}

/**
 * Parses an `info` line. Returns null for lines without depth and score
 * (`info string ...`, `info currmove ...`), which carry nothing we store.
 */
export function parseInfoLine(line: string): UciInfo | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== 'info') return null;

  let depth: number | undefined;
  let multipv = 1;
  let cp: number | undefined;
  let mate: number | undefined;
  let bound: UciInfo['bound'];
  let pv: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    switch (tok) {
      case 'string':
        // Free text runs to the end of the line and may contain keywords.
        return null;
      case 'depth':
        depth = toInt(tokens[++i]);
        break;
      case 'multipv':
        multipv = toInt(tokens[++i]) ?? 1;
        break;
      case 'score': {
        const kind = tokens[++i];
        const value = toInt(tokens[++i]);
        if (kind === 'cp') cp = value;
        else if (kind === 'mate') mate = value;
        const next = tokens[i + 1];
        if (next === 'lowerbound' || next === 'upperbound') {
          bound = next === 'lowerbound' ? 'lower' : 'upper';
          i++;
        }
        break;
      }
      case 'pv':
        pv = tokens.slice(i + 1);
        i = tokens.length;
        break;
      default:
        break;
    }
  }

  if (depth === undefined || (cp === undefined && mate === undefined)) return null;
  const info: UciInfo = { depth, multipv, pv };
  if (cp !== undefined) info.cp = cp;
  if (mate !== undefined) info.mate = mate;
  if (bound) info.bound = bound;
  return info;
}

/** Parses `bestmove <uci> [ponder <uci>]`; null for any other line. */
export function parseBestMove(line: string): UciBestMove | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== 'bestmove') return null;
  const result: UciBestMove = {};
  const move = tokens[1];
  if (move && move !== '(none)' && move !== '0000') result.bestmove = move;
  if (tokens[2] === 'ponder' && tokens[3]) result.ponder = tokens[3];
  return result;
}

export function sideToMove(fen: string): Color {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'black' : 'white';
}

/**
 * Converts a side-to-move score to White's point of view.
 * `mate 0` (side to move is already mated) stays 0: its sign cannot be flipped,
 * so consumers resolve it from the FEN's side to move (see winProb.ts).
 */
export function toWhitePov(
  score: { cp?: number; mate?: number },
  fen: string,
): { cp?: number; mate?: number } {
  const sign = sideToMove(fen) === 'white' ? 1 : -1;
  if (score.mate !== undefined) return { mate: score.mate === 0 ? 0 : sign * score.mate };
  if (score.cp !== undefined) return { cp: sign * score.cp === 0 ? 0 : sign * score.cp };
  return {};
}

function toInt(token: string | undefined): number | undefined {
  if (token === undefined) return undefined;
  const n = Number.parseInt(token, 10);
  return Number.isFinite(n) ? n : undefined;
}
