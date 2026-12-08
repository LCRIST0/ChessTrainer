// Pure position-tree logic behind repertoire detection: replay games, count
// moves per position (keyed by EPD so transpositions merge), extract lines.

import { Chess } from 'chess.js';
import { DETECT_MIN_REPLY_SHARE, LABEL_THRESHOLDS, MIN_PATTERN_OCCURRENCES } from '@/core/constants';
import type { DetectedLine } from '@/core/contracts';
import type { Color, Game, MoveEval } from '@/core/types';

export type DetectedEdge = DetectedLine['edges'][number];

export interface Step {
  fromEpd: string;
  fromFen: string;
  toEpd: string;
  toFen: string;
  /** 0-based index of the move in the game (ply of the position it is played from). */
  index: number;
  san: string;
  uci: string;
}

export interface MoveStat {
  san: string;
  uci: string;
  toEpd: string;
  gameIds: Set<string>;
}

export interface PositionNode {
  epd: string;
  fen: string;
  /** Games that reached this position, with the ply index where they first did. */
  games: Map<string, number>;
  moves: Map<string, MoveStat>;
}

export type PositionTree = Map<string, PositionNode>;

/** Must match src/import/openings.ts epdOf (chess.js FEN, first four fields). */
export function epdOfFen(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export const START_FEN = new Chess().fen();
export const START_EPD = epdOfFen(START_FEN);

/** Replays a game's first `maxPlies` moves; stops early at an illegal move. */
export function walkGame(sanMoves: readonly string[], maxPlies: number): Step[] {
  const chess = new Chess();
  const steps: Step[] = [];
  const limit = Math.min(sanMoves.length, maxPlies);
  for (let i = 0; i < limit; i++) {
    const fromFen = chess.fen();
    let move;
    try {
      move = chess.move(sanMoves[i] as string);
    } catch {
      break;
    }
    const toFen = chess.fen();
    steps.push({
      fromEpd: epdOfFen(fromFen),
      fromFen,
      toEpd: epdOfFen(toFen),
      toFen,
      index: i,
      san: move.san,
      uci: move.from + move.to + (move.promotion ?? ''),
    });
  }
  return steps;
}

function nodeFor(tree: PositionTree, epd: string, fen: string): PositionNode {
  let node = tree.get(epd);
  if (!node) {
    node = { epd, fen, games: new Map(), moves: new Map() };
    tree.set(epd, node);
  }
  return node;
}

export function buildTree(walks: readonly { gameId: string; steps: readonly Step[] }[]): PositionTree {
  const tree: PositionTree = new Map();
  nodeFor(tree, START_EPD, START_FEN);
  for (const { gameId, steps } of walks) {
    const root = tree.get(START_EPD)!;
    if (!root.games.has(gameId)) root.games.set(gameId, 0);
    for (const s of steps) {
      const from = nodeFor(tree, s.fromEpd, s.fromFen);
      let stat = from.moves.get(s.uci);
      if (!stat) {
        stat = { san: s.san, uci: s.uci, toEpd: s.toEpd, gameIds: new Set() };
        from.moves.set(s.uci, stat);
      }
      stat.gameIds.add(gameId);
      // Counted on arrival, so games that end here still count as reaching it.
      const to = nodeFor(tree, s.toEpd, s.toFen);
      if (!to.games.has(gameId)) to.games.set(gameId, s.index + 1);
    }
  }
  return tree;
}

export function sideToMove(epd: string): Color {
  return epd.split(' ')[1] === 'b' ? 'black' : 'white';
}

/** Most played first; ties by SAN so results are stable. */
export function sortedMoves(node: PositionNode): MoveStat[] {
  return [...node.moves.values()].sort((a, b) => b.gameIds.size - a.gameIds.size || a.san.localeCompare(b.san));
}

/** Games that left the position with some move (the denominator of a reply share). */
function continuingGames(node: PositionNode): number {
  const ids = new Set<string>();
  for (const m of node.moves.values()) for (const id of m.gameIds) ids.add(id);
  return ids.size;
}

/**
 * Walks the tree from the initial position. User positions: the user's most
 * frequent move, if reached at least MIN_PATTERN_OCCURRENCES times (else the
 * branch stops). Opponent positions: every reply with share ≥ DETECT_MIN_REPLY_SHARE.
 * Each position is expanded once, so transpositions do not duplicate moves.
 */
export function extractEdges(tree: PositionTree, userColor: Color, maxPlies: number): DetectedEdge[] {
  const edges: DetectedEdge[] = [];
  const expanded = new Set<string>();

  const visit = (epd: string, ply: number): void => {
    if (ply >= maxPlies || expanded.has(epd)) return;
    const node = tree.get(epd);
    if (!node) return;
    expanded.add(epd);
    const base = { fromEpd: node.epd, fromFen: node.fen, ply: ply + 1, origin: 'games' as const };
    if (sideToMove(epd) === userColor) {
      if (node.games.size < MIN_PATTERN_OCCURRENCES) return;
      const best = sortedMoves(node)[0];
      if (!best) return;
      edges.push({ ...base, toEpd: best.toEpd, san: best.san, uci: best.uci, side: 'user' });
      visit(best.toEpd, ply + 1);
      return;
    }
    const total = continuingGames(node);
    for (const m of sortedMoves(node)) {
      const share = m.gameIds.size / total;
      if (share < DETECT_MIN_REPLY_SHARE) continue;
      edges.push({ ...base, toEpd: m.toEpd, san: m.san, uci: m.uci, side: 'opponent', share });
      visit(m.toEpd, ply + 1);
    }
  };

  visit(START_EPD, 0);
  return edges;
}

/** The user's moves and the most common opponent replies, from the initial position. */
export function mainLine(edges: readonly DetectedEdge[]): string[] {
  const byFrom = new Map<string, DetectedEdge[]>();
  for (const e of edges) {
    const list = byFrom.get(e.fromEpd) ?? [];
    list.push(e);
    byFrom.set(e.fromEpd, list);
  }
  const san: string[] = [];
  const seen = new Set<string>();
  let epd = START_EPD;
  for (;;) {
    if (seen.has(epd)) break;
    seen.add(epd);
    const next = byFrom.get(epd)?.reduce((a, b) => ((b.share ?? 1) > (a.share ?? 1) ? b : a));
    if (!next) break;
    san.push(next.san);
    epd = next.toEpd;
  }
  return san;
}

export function uciToSan(fen: string, uci: string): string | undefined {
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined }).san;
  } catch {
    return undefined;
  }
}

/**
 * Sets engineWarning on user moves that lose, on average over the analyzed
 * games that played them, at least LABEL_THRESHOLDS.inaccuracy. The better
 * move is the engine's most frequent best move there (our own Stockfish runs).
 */
export function addEngineWarnings(
  edges: DetectedEdge[],
  tree: PositionTree,
  movesByGame: ReadonlyMap<string, readonly MoveEval[]>,
): void {
  for (const edge of edges) {
    if (edge.side !== 'user') continue;
    const node = tree.get(edge.fromEpd);
    const stat = node?.moves.get(edge.uci);
    if (!node || !stat) continue;
    const losses: number[] = [];
    const best = new Map<string, number>();
    for (const gameId of stat.gameIds) {
      const index = node.games.get(gameId);
      const evals = movesByGame.get(gameId);
      if (index === undefined || !evals) continue;
      const ev = evals.find((m) => m.ply === index + 1);
      if (!ev || ev.uci !== edge.uci) continue; // reached here by another path; not this move
      losses.push(ev.winProbLoss);
      const bm = ev.before.bestMoveUci;
      if (bm && bm !== edge.uci) best.set(bm, (best.get(bm) ?? 0) + 1);
    }
    if (losses.length === 0) continue;
    const avg = losses.reduce((a, b) => a + b, 0) / losses.length;
    if (avg < LABEL_THRESHOLDS.inaccuracy) continue;
    const bestUci = [...best.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const betterSan = bestUci ? uciToSan(edge.fromFen, bestUci) : undefined;
    if (betterSan) edge.engineWarning = { winProbLoss: avg, betterSan };
  }
}

/** Games grouped by how the line starts: the first user move as White; the opponent's first move and the user's reply as Black. */
export function lineKey(game: Pick<Game, 'sanMoves'>, color: Color): string | undefined {
  const n = color === 'white' ? 1 : 2;
  if (game.sanMoves.length < n) return undefined;
  return game.sanMoves.slice(0, n).join(' ');
}

/** "1. e4 c6 2. d4" */
export function formatMoves(san: readonly string[]): string {
  return san.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ');
}
