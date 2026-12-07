import { Chess } from 'chess.js';
import { DEEP_DEPTH, DEEP_RECHECK_SWING, SHALLOW_DEPTH } from '@/core/constants';
import type { AnalyzeOptions, Analyzer, Engine, PhaseClassifier } from '@/core/contracts';
import type { Color, Game, GameAnalysis, GameSummary, MoveEval, MoveLabel, PositionEval } from '@/core/types';
import { throwIfAborted } from './abort';
import { gameAccuracy, moveAccuracy } from './accuracy';
import { labelMove } from './labels';
import { classifyPhase as defaultClassifier } from './phase';
import { sideToMove } from './uci';
import { winProbFor } from './winProb';

export interface AnalyzerOptions {
  shallowDepth?: number;
  deepDepth?: number;
  now?: () => number;
}

/** A game replayed into positions: fens[i] is the position after ply i (fens[0] = start). */
export interface ReplayedGame {
  fens: string[];
  ucis: string[];
  /** Evaluations for positions the engine cannot search (checkmate/stalemate), by index. */
  terminal: Map<number, PositionEval>;
}

/** Positions start from the PGN's [FEN] tag when present (games from a set-up position). */
export function replayGame(game: Pick<Game, 'pgn' | 'sanMoves'>): ReplayedGame {
  const startFen = /\[FEN\s+"([^"]+)"\]/.exec(game.pgn)?.[1];
  const chess = startFen ? new Chess(startFen) : new Chess();
  const fens = [chess.fen()];
  const ucis: string[] = [];
  const terminal = new Map<number, PositionEval>();
  for (const [i, san] of game.sanMoves.entries()) {
    let move: ReturnType<Chess['move']>;
    try {
      move = chess.move(san);
    } catch {
      throw new Error(`Illegal move "${san}" at ply ${i + 1}`);
    }
    ucis.push(move.lan);
    const fen = chess.fen();
    fens.push(fen);
    if (chess.isCheckmate()) terminal.set(i + 1, { fen, mate: 0, depth: 0 });
    else if (chess.isStalemate()) terminal.set(i + 1, { fen, cp: 0, depth: 0 });
  }
  return { fens, ucis, terminal };
}

const emptyCounts = (): Record<MoveLabel, number> => ({
  best: 0,
  good: 0,
  inaccuracy: 0,
  mistake: 0,
  blunder: 0,
});

/**
 * Two-pass analysis: every position at shallow depth, then a deep re-check of
 * both sides of any move whose shallow loss looks significant. Deep results
 * override shallow ones, so labels come from the most reliable search.
 */
export class GameAnalyzer implements Analyzer {
  private readonly engine: Engine;
  private readonly classify: PhaseClassifier;
  private readonly shallowDepth: number;
  private readonly deepDepth: number;
  private readonly now: () => number;

  constructor(engine: Engine, classifier: PhaseClassifier = defaultClassifier, options: AnalyzerOptions = {}) {
    this.engine = engine;
    this.classify = classifier;
    this.shallowDepth = options.shallowDepth ?? SHALLOW_DEPTH;
    this.deepDepth = options.deepDepth ?? DEEP_DEPTH;
    this.now = options.now ?? Date.now;
  }

  async analyzeGame(game: Game, opts: AnalyzeOptions = {}): Promise<GameAnalysis> {
    const { signal, onPly } = opts;
    throwIfAborted(signal);
    const { fens, ucis, terminal } = replayGame(game);

    // Progress counts positions: N+1 in pass 1, then the deep re-checks are added to the total.
    let done = 0;
    let total = fens.length;
    const tick = () => onPly?.(++done, total);

    const shallow = new Map<string, PositionEval>();
    const evalAt = async (index: number, depth: number, cache: Map<string, PositionEval>) => {
      const fen = fens[index]!;
      const known = terminal.get(index) ?? cache.get(fen);
      if (known) return known;
      throwIfAborted(signal);
      const ev = await this.engine.evaluate(fen, { depth, signal });
      cache.set(fen, ev);
      return ev;
    };

    for (let i = 0; i < fens.length; i++) {
      await evalAt(i, this.shallowDepth, shallow);
      tick();
    }

    const deepIndexes = new Set<number>();
    for (let ply = 1; ply < fens.length; ply++) {
      const loss = this.lossAt(ply, fens, shallow, terminal);
      if (loss >= DEEP_RECHECK_SWING) {
        for (const index of [ply - 1, ply]) if (!terminal.has(index)) deepIndexes.add(index);
      }
    }

    const deep = new Map<string, PositionEval>();
    total += deepIndexes.size;
    for (const index of [...deepIndexes].sort((a, b) => a - b)) {
      await evalAt(index, this.deepDepth, deep);
      tick();
    }

    const best = (index: number): PositionEval => {
      const fen = fens[index]!;
      return terminal.get(index) ?? deep.get(fen) ?? shallow.get(fen)!;
    };

    const moves: MoveEval[] = [];
    for (let ply = 1; ply < fens.length; ply++) {
      const before = best(ply - 1);
      const after = best(ply);
      const color = sideToMove(fens[ply - 1]!);
      const winProbBefore = winProbFor(before, color);
      const winProbAfter = winProbFor(after, color);
      const winProbLoss = Math.max(0, winProbBefore - winProbAfter);
      const uci = ucis[ply - 1]!;
      moves.push({
        ply,
        san: game.sanMoves[ply - 1]!,
        uci,
        color,
        phase: this.classify(fens[ply - 1]!, ply, game.openingPly),
        before,
        after,
        winProbBefore,
        winProbAfter,
        winProbLoss,
        label: labelMove(winProbLoss, uci, before.bestMoveUci),
      });
    }

    return {
      gameId: game.id,
      engine: this.engine.id,
      analyzedAt: this.now(),
      moves,
      summary: summarize(game.id, moves, game.playerColor),
    };
  }

  private lossAt(ply: number, fens: string[], cache: Map<string, PositionEval>, terminal: Map<number, PositionEval>): number {
    const before = terminal.get(ply - 1) ?? cache.get(fens[ply - 1]!)!;
    const after = terminal.get(ply) ?? cache.get(fens[ply]!)!;
    const color = sideToMove(fens[ply - 1]!);
    return Math.max(0, winProbFor(before, color) - winProbFor(after, color));
  }
}

/** Summary over the app user's moves only. */
export function summarize(gameId: string, moves: readonly MoveEval[], playerColor: Color): GameSummary {
  const mine = moves.filter((m) => m.color === playerColor);
  const counts = emptyCounts();
  for (const m of mine) counts[m.label]++;

  const summary: GameSummary = {
    gameId,
    accuracy: gameAccuracy(mine.map((m) => moveAccuracy(m.winProbBefore, m.winProbAfter))),
    counts,
  };

  const firstMistake = mine.find((m) => m.label === 'mistake' || m.label === 'blunder');
  if (firstMistake) {
    summary.firstMistakePly = firstMistake.ply;
    summary.firstMistakePhase = firstMistake.phase;
  }

  // Earliest move wins ties, matching how a player would recall "where it went wrong".
  let worst: MoveEval | undefined;
  for (const m of mine) if (m.winProbLoss > (worst?.winProbLoss ?? 0)) worst = m;
  if (worst) summary.decisivePhase = worst.phase;

  return summary;
}
