// One-time upgrade of stored analyses: adds phase accuracy and theory depth to
// summaries saved before those fields existed, from the stored per-move evals,
// without running the engine.

import type { GameRepository } from '@/core/contracts';
import type { Game, MoveEval } from '@/core/types';
import { labelMove, rebuildSummary } from '@/engine';
import { getLogger } from '@/log';

const log = getLogger('app');

/**
 * Analyses saved before the theory rule scored losses on theory moves. A fresh
 * analysis gives those moves no loss and a best/good label, so apply the same
 * before rebuilding the summary.
 */
export function normalizeTheoryMoves(game: Game, moves: MoveEval[]): MoveEval[] {
  const theoryPly = game.openingPly ?? 0;
  return moves.map((m) =>
    m.ply <= theoryPly && (m.winProbLoss !== 0 || m.label !== labelMove(0, m.uci, m.before.bestMoveUci))
      ? { ...m, winProbLoss: 0, label: labelMove(0, m.uci, m.before.bestMoveUci) }
      : m,
  );
}

/** Upgrades analyses in the current window. Returns how many were updated. */
export async function backfillSummaries(repo: GameRepository, now: number = Date.now()): Promise<number> {
  const done = log.time('app.backfill_done', 'Upgraded stored analyses with phase accuracy');
  let updated = 0;
  // Only games in the window still have per-move evals; pruned ones keep summaries only.
  for (const game of await repo.getAnalyzedWindow(now)) {
    const analysis = await repo.getAnalysis(game.id);
    if (!analysis?.moves || analysis.summary.theoryPly !== undefined) continue;
    const moves = normalizeTheoryMoves(game, analysis.moves);
    await repo.saveAnalysis({ ...analysis, moves, summary: rebuildSummary(game, moves) });
    updated += 1;
  }
  if (updated > 0) done({ updated });
  return updated;
}
