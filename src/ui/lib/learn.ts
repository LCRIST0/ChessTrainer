// Pure helpers for Learn, Practice and Review: origin labels, the sentences
// about replaced moves and engine verdicts, and walkthrough steps.

import { Chess } from 'chess.js';
import type { MoveVerdict } from '@/core/contracts';
import type { Color, MoveOrigin, RepertoireEdge } from '@/core/types';
import { formatEval, moveNumberLabel } from './format';
import { epdOf, sideToMove } from './openings';

export const ORIGIN_LABELS: Record<MoveOrigin, string> = {
  games: 'From your games',
  explorer: 'Popular at your rating',
  engine: 'Engine move',
  catalog: 'From the opening book',
  manual: 'Your edit',
};

/** "4…Bf5" for Black's ply, "4.Nf3" for White's. */
export function moveText(ply: number, san: string): string {
  return `${moveNumberLabel(ply)}${san}`;
}

/** Whole percent of win probability; anything above zero shows at least 1%. */
export function lossPercent(winProbLoss: number): number {
  if (winProbLoss <= 0) return 0;
  return Math.max(1, Math.round(winProbLoss * 100));
}

/** "You usually played 4…Bf5 here (−8% per the engine); this repertoire uses 4…Nd7." */
export function replacedText(edge: Pick<RepertoireEdge, 'ply' | 'san' | 'replacedFrom'>): string | undefined {
  const from = edge.replacedFrom;
  if (!from) return undefined;
  return `You usually played ${moveText(edge.ply, from.san)} here (−${lossPercent(from.winProbLoss)}% per the engine); this repertoire uses ${moveText(edge.ply, edge.san)}.`;
}

/** Engine verdict in one line, evals in pawns from White's view: "4…Bf5 −0.4, loses 8% · best 4…Nd7 +0.3". */
export function verdictText(v: MoveVerdict, ply: number): string {
  const played = moveText(ply, v.san);
  if (v.san === v.bestSan || v.winProbLoss <= 0) return `${played} is the engine's top choice (${formatEval(v.after, 1)}).`;
  return `${played} ${formatEval(v.after, 1)}, loses ${lossPercent(v.winProbLoss)}% · best ${moveText(ply, v.bestSan)} ${formatEval(v.best, 1)}`;
}

/** Ply of the move played from a FEN (1 = White's first move). */
export function plyFromFen(fen: string): number {
  const parts = fen.split(' ');
  return (Number(parts[5] ?? 1) - 1) * 2 + (parts[1] === 'b' ? 2 : 1);
}

export interface WalkStep {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  fromFen: string;
  fen: string;
  side: 'user' | 'opponent';
  why?: string;
  /** The repertoire's edge for this exact move, if the repertoire has it. */
  edge?: RepertoireEdge;
  /** User steps: the repertoire's move at this position, when it differs from the step's move. */
  repertoireMove?: RepertoireEdge;
}

/** Replays a line and pairs each move with its reason and the repertoire's edges. Stops at an illegal move. */
export function buildSteps(
  sanMoves: readonly string[],
  color: Color,
  edges: readonly RepertoireEdge[],
  whys: readonly (string | undefined)[] = [],
): WalkStep[] {
  const chess = new Chess();
  const steps: WalkStep[] = [];
  for (const [i, san] of sanMoves.entries()) {
    const fromFen = chess.fen();
    let move;
    try {
      move = chess.move(san);
    } catch {
      break;
    }
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const fromEpd = epdOf(fromFen);
    const side = sideToMove(fromFen) === color ? 'user' : 'opponent';
    const edge = edges.find((e) => e.fromEpd === fromEpd && e.uci === uci);
    const step: WalkStep = { ply: i + 1, san: move.san, uci, from: move.from, to: move.to, fromFen, fen: chess.fen(), side };
    const why = whys[i];
    if (why) step.why = why;
    if (edge) step.edge = edge;
    if (side === 'user' && !edge) {
      const other = edges.find((e) => e.fromEpd === fromEpd && e.side === 'user');
      if (other) step.repertoireMove = other;
    }
    steps.push(step);
  }
  return steps;
}

/** True when the repertoire has a user move at this position, i.e. the line goes on. */
export function hasUserMove(edges: readonly RepertoireEdge[], fen: string): boolean {
  const epd = epdOf(fen);
  return edges.some((e) => e.fromEpd === epd && e.side === 'user');
}
