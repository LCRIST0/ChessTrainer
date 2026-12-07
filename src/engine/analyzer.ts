import { Chess } from 'chess.js';
import { DEEP_DEPTH, DEEP_RECHECK_SWING, SHALLOW_DEPTH } from '@/core/constants';
import type { AnalyzeOptions, Analyzer, Engine, PhaseClassifier } from '@/core/contracts';
import type { Color, Game, GameAnalysis, GameSummary, MoveEval, MoveLabel, PositionEval } from '@/core/types';
import { getLogger } from '@/log';
import { isAbortError, throwIfAborted } from './abort';
import { gameAccuracy, moveAccuracy } from './accuracy';
import { labelMove } from './labels';
import { classifyPhase as defaultClassifier } from './phase';
import { sideToMove } from './uci';
import { winProbFor } from './winProb';

const log = getLogger('analyzer');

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

/** A game that cannot be replayed; carries where it broke so the log can point at it. */
export class ReplayError extends Error {
  override readonly name = 'ReplayError';
  constructor(
    message: string,
    /** Ply of the move that failed (1-based); 0 when the whole game is rejected up front. */
    readonly ply: number,
    /** Position before the failing move. */
    readonly fen?: string,
  ) {
    super(message);
  }
}

const SUPPORTED_VARIANTS = new Set(['', 'standard', 'from position']);

/** Reads a PGN header value, e.g. pgnTag(pgn, 'Variant'). */
function pgnTag(pgn: string, tag: string): string | undefined {
  return new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`).exec(pgn)?.[1];
}

const is960 = (variant: string) => /960|fischer/i.test(variant);

function gameLabel(id: string | undefined): string {
  return id ? ` in game ${id}` : '';
}

/** "23. Qxe9" for White, "23... Qxe9" for Black, as a player would write it. */
function moveLabel(chess: Chess, san: string): string {
  return `${chess.moveNumber()}${chess.turn() === 'w' ? '.' : '...'} ${san}`;
}

/**
 * Replays a game into positions. Positions start from the PGN's [FEN] tag when
 * present (games from a set-up position). Throws ReplayError with a readable
 * message for variants and illegal moves.
 */
export function replayGame(game: Pick<Game, 'pgn' | 'sanMoves'> & { id?: string }): ReplayedGame {
  const variant = (pgnTag(game.pgn, 'Variant') ?? '').trim();
  if (is960(variant)) throw new ReplayError(`Chess960 games are not supported${gameLabel(game.id)}`, 0);
  if (!SUPPORTED_VARIANTS.has(variant.toLowerCase())) {
    throw new ReplayError(`${variant} games are not supported${gameLabel(game.id)}`, 0);
  }

  const startFen = pgnTag(game.pgn, 'FEN');
  let chess: Chess;
  try {
    chess = startFen ? new Chess(startFen) : new Chess();
  } catch (err) {
    throw new ReplayError(`Invalid starting position "${startFen}"${gameLabel(game.id)}: ${(err as Error).message}`, 0, startFen);
  }
  const fens = [chess.fen()];
  const ucis: string[] = [];
  const terminal = new Map<number, PositionEval>();
  for (const [i, san] of game.sanMoves.entries()) {
    let move: ReturnType<Chess['move']>;
    try {
      move = chess.move(san);
    } catch {
      const fen = chess.fen();
      // Without a Variant tag, a rejected castle is the usual sign of a Chess960 game.
      if (/^O-O/.test(san)) {
        throw new ReplayError(
          `Illegal castling ${moveLabel(chess, san)}${gameLabel(game.id)}; this looks like a Chess960 game, and Chess960 games are not supported`,
          i + 1,
          fen,
        );
      }
      throw new ReplayError(`Illegal move ${moveLabel(chess, san)}${gameLabel(game.id)}`, i + 1, fen);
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
    // Where the analysis currently is, so a failure can be traced to a position.
    const at: { ply: number; fen?: string } = { ply: 0 };
    try {
      return await this.run(game, opts, at);
    } catch (err) {
      if (isAbortError(err) || opts.signal?.aborted) {
        log.debug('analyzer.game_aborted', `Analysis of game ${game.id} was stopped`, { gameId: game.id, ply: at.ply });
        throw err;
      }
      if (err instanceof ReplayError) {
        at.ply = err.ply;
        at.fen = err.fen;
      }
      const reason = err instanceof Error ? err.message : String(err);
      const data: Record<string, unknown> = { gameId: game.id, ply: at.ply, plies: game.sanMoves.length, engine: this.engine.id };
      if (at.fen) data.fen = at.fen;
      log.error('analyzer.game_failed', `Could not analyze game ${game.id}: ${reason}`, data, err);
      throw err;
    }
  }

  private async run(game: Game, opts: AnalyzeOptions, at: { ply: number; fen?: string }): Promise<GameAnalysis> {
    const { signal, onPly } = opts;
    throwIfAborted(signal);
    const started = performance.now();
    const plies = game.sanMoves.length;
    log.debug('analyzer.game_started', `Analyzing game ${game.id}`, { gameId: game.id, plies });
    const { fens, ucis, terminal } = replayGame(game);

    // Progress counts positions: N+1 in pass 1, then the deep re-checks are added to the total.
    let done = 0;
    let total = fens.length;
    const tick = () => onPly?.(++done, total);

    let searches = 0;
    const shallow = new Map<string, PositionEval>();
    const evalAt = async (index: number, depth: number, cache: Map<string, PositionEval>) => {
      const fen = fens[index]!;
      const known = terminal.get(index) ?? cache.get(fen);
      if (known) return known;
      throwIfAborted(signal);
      at.ply = index;
      at.fen = fen;
      const ev = await this.engine.evaluate(fen, { depth, signal });
      searches++;
      cache.set(fen, ev);
      return ev;
    };

    for (let i = 0; i < fens.length; i++) {
      await evalAt(i, this.shallowDepth, shallow);
      tick();
    }
    const shallowDone = performance.now();

    // Moves up to openingPly are known theory: never a mistake, never re-checked.
    const theoryPly = game.openingPly ?? 0;
    const deepIndexes = new Set<number>();
    for (let ply = 1; ply < fens.length; ply++) {
      // Only the player's moves feed stats and drills, so only they get the deep pass.
      if (ply <= theoryPly || sideToMove(fens[ply - 1]!) !== game.playerColor) continue;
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
    const deepDone = performance.now();
    at.fen = undefined;

    const best = (index: number): PositionEval => {
      const fen = fens[index]!;
      return terminal.get(index) ?? deep.get(fen) ?? shallow.get(fen)!;
    };

    const moves: MoveEval[] = [];
    for (let ply = 1; ply < fens.length; ply++) {
      at.ply = ply;
      const before = best(ply - 1);
      const after = best(ply);
      const color = sideToMove(fens[ply - 1]!);
      const winProbBefore = winProbFor(before, color);
      const winProbAfter = winProbFor(after, color);
      const winProbLoss = ply <= theoryPly ? 0 : Math.max(0, winProbBefore - winProbAfter);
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

    const summary = summarize(game.id, moves, game.playerColor);
    const ms = Math.round(performance.now() - started);
    log.info('analyzer.game_done', `Analyzed game ${game.id}: ${plies} moves in ${formatSeconds(ms)}`, {
      gameId: game.id,
      engine: this.engine.id,
      plies,
      positions: fens.length,
      searches,
      deepRechecks: deepIndexes.size,
      theoryPly,
      shallowMs: Math.round(shallowDone - started),
      deepMs: Math.round(deepDone - shallowDone),
      ms,
      // Per engine search actually run: cached and terminal positions cost nothing.
      msPerPosition: searches > 0 ? Math.round(ms / searches) : 0,
      accuracy: Math.round(summary.accuracy * 10) / 10,
      mistakes: summary.counts.mistake,
      blunders: summary.counts.blunder,
    });

    return {
      gameId: game.id,
      engine: this.engine.id,
      analyzedAt: this.now(),
      moves,
      summary,
    };
  }

  private lossAt(ply: number, fens: string[], cache: Map<string, PositionEval>, terminal: Map<number, PositionEval>): number {
    const before = terminal.get(ply - 1) ?? cache.get(fens[ply - 1]!)!;
    const after = terminal.get(ply) ?? cache.get(fens[ply]!)!;
    const color = sideToMove(fens[ply - 1]!);
    return Math.max(0, winProbFor(before, color) - winProbFor(after, color));
  }
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Summary over the app user's moves only. */
export function summarize(gameId: string, moves: readonly MoveEval[], playerColor: Color): GameSummary {
  const mine = moves.filter((m) => m.color === playerColor);
  const counts = emptyCounts();
  for (const m of mine) counts[m.label]++;

  const summary: GameSummary = {
    gameId,
    // Uses winProbLoss so theory moves (loss forced to 0) count as accurate.
    accuracy: gameAccuracy(mine.map((m) => moveAccuracy(m.winProbBefore, m.winProbBefore - m.winProbLoss))),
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
