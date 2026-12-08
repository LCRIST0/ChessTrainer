import type { Color, Game, GamePhase, GameSummary, MoveEval, MoveLabel } from '@/core/types';
import { gameAccuracy, moveAccuracy } from './accuracy';

const PHASES: readonly GamePhase[] = ['opening', 'middlegame', 'endgame'];

const emptyCounts = (): Record<MoveLabel, number> => ({
  best: 0,
  good: 0,
  inaccuracy: 0,
  mistake: 0,
  blunder: 0,
});

/** Uses winProbLoss rather than winProbAfter so theory moves (loss forced to 0) score as accurate. */
const accuracyOf = (m: MoveEval): number => moveAccuracy(m.winProbBefore, m.winProbBefore - m.winProbLoss);

/**
 * Whether a move counts towards its phase's accuracy. Theory moves are dropped
 * from the opening only: an opening score full of book moves at 100 would hide
 * how the player does once on their own.
 */
const countsForPhase = (m: MoveEval, theoryPly: number): boolean => m.phase !== 'opening' || m.ply > theoryPly;

/**
 * Summary over the app user's moves only. `theoryPly` is the last known-theory
 * ply (game.openingPly at analysis time); it only affects the opening accuracy.
 */
export function summarize(gameId: string, moves: readonly MoveEval[], playerColor: Color, theoryPly = 0): GameSummary {
  const mine = moves.filter((m) => m.color === playerColor);
  const counts = emptyCounts();
  for (const m of mine) counts[m.label]++;

  const phaseAccuracy: Partial<Record<GamePhase, number>> = {};
  const phaseMoves: Partial<Record<GamePhase, number>> = {};
  for (const phase of PHASES) {
    const counted = mine.filter((m) => m.phase === phase && countsForPhase(m, theoryPly));
    // An empty phase is left out: 0 would read as "played terribly", 100 as "played perfectly".
    if (counted.length === 0) continue;
    phaseAccuracy[phase] = gameAccuracy(counted.map(accuracyOf));
    phaseMoves[phase] = counted.length;
  }

  const summary: GameSummary = {
    gameId,
    accuracy: gameAccuracy(mine.map(accuracyOf)),
    counts,
    // Always present, even when empty, so a saved summary shows it was built with phase data.
    phaseAccuracy,
    phaseMoves,
    theoryPly,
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

/**
 * Rebuilds a game's summary from its saved move evaluations, without the engine.
 * Gives exactly what the analyzer produces for the same game and moves, so
 * analyses saved before newer summary fields existed can be backfilled.
 * Assumes game.openingPly is the value the moves were analyzed with.
 */
export function rebuildSummary(game: Game, moves: MoveEval[]): GameSummary {
  return summarize(game.id, moves, game.playerColor, game.openingPly ?? 0);
}
