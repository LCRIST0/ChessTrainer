// Pure helpers for repertoire trees. A tree is a set of edges keyed by the
// position they are played from (EPD), so transpositions share one node.

import { Chess } from 'chess.js';
import type { Color, FsrsState, MoveOrigin, Repertoire, RepertoireEdge, TrainingCard } from '@/core/types';
import { emptyFsrsState } from './fsrs';

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** EPD = the first four FEN fields (placement, side, castling, en passant). */
export function epdFromFen(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

export function edgeId(repertoireId: string, fromEpd: string, uci: string): string {
  return `${repertoireId}:${fromEpd}:${uci}`;
}

export function cardId(repertoireId: string, fromEpd: string): string {
  return `${repertoireId}:${fromEpd}`;
}

/** Edge, card and uncovered ids start with the repertoire id, which never contains ':'. */
export function repertoireIdOf(id: string): string {
  const i = id.indexOf(':');
  return i < 0 ? id : id.slice(0, i);
}

export function sideToMove(fen: string): Color {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'black' : 'white';
}

/** Ply number (1 = White's first move) of the move about to be played from this FEN. */
export function plyOfMoveFrom(fen: string): number {
  const fields = fen.trim().split(/\s+/);
  const fullmove = Number(fields[5] ?? '1') || 1;
  return (fullmove - 1) * 2 + (fields[1] === 'b' ? 2 : 1);
}

export interface PlayedMove {
  san: string;
  uci: string;
  fromFen: string;
  toFen: string;
}

/**
 * Plays one move (SAN, or UCI like "e7e8q") from a FEN. chess.js's permissive
 * parser also accepts sloppy SAN ("Nf3+", "0-0"). Returns undefined if illegal.
 */
export function playMove(fen: string, move: string): PlayedMove | undefined {
  const chess = new Chess(fen);
  try {
    const m = chess.move(move.trim());
    return { san: m.san, uci: m.lan, fromFen: fen, toFen: chess.fen() };
  } catch {
    return undefined;
  }
}

export function playUci(fen: string, uci: string): PlayedMove | undefined {
  const chess = new Chess(fen);
  try {
    const promotion = uci.length > 4 ? uci.slice(4, 5) : undefined;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(promotion ? { promotion } : {}) });
    return { san: m.san, uci: m.lan, fromFen: fen, toFen: chess.fen() };
  } catch {
    return undefined;
  }
}

/** Replays SAN moves from the initial position; throws a readable error on an illegal move. */
export function replaySan(sans: string[], startFen = INITIAL_FEN): PlayedMove[] {
  const out: PlayedMove[] = [];
  let fen = startFen;
  sans.forEach((san, i) => {
    const m = playMove(fen, san);
    if (!m) throw new Error(`Move ${i + 1} (${san}) is not legal in this line.`);
    out.push(m);
    fen = m.toFen;
  });
  return out;
}

export interface EdgeInput {
  repertoireId: string;
  color: Color;
  fromFen: string;
  /** SAN (or UCI) of the move. */
  move: string;
  origin: MoveOrigin;
  share?: number;
  /** Plies from the initial position to fromFen; defaults to the FEN's move counters. */
  ply?: number;
}

/** Builds an edge by playing the move with chess.js; throws if the move is illegal. */
export function buildEdge(input: EdgeInput): RepertoireEdge {
  const m = playMove(input.fromFen, input.move);
  if (!m) throw new Error(`${input.move} is not a legal move in this position.`);
  return edgeFromPlayed(input.repertoireId, input.color, m, input.origin, input.ply, input.share);
}

export function edgeFromPlayed(
  repertoireId: string,
  color: Color,
  m: PlayedMove,
  origin: MoveOrigin,
  ply?: number,
  share?: number,
): RepertoireEdge {
  const fromEpd = epdFromFen(m.fromFen);
  const edge: RepertoireEdge = {
    id: edgeId(repertoireId, fromEpd, m.uci),
    repertoireId,
    fromEpd,
    fromFen: m.fromFen,
    toEpd: epdFromFen(m.toFen),
    san: m.san,
    uci: m.uci,
    ply: ply ?? plyOfMoveFrom(m.fromFen),
    side: sideToMove(m.fromFen) === color ? 'user' : 'opponent',
    origin,
  };
  if (share !== undefined) edge.share = share;
  return edge;
}

/** Edges for a SAN line from the initial position (e.g. a named opening's moves). */
export function edgesFromSanLine(repertoireId: string, color: Color, sans: string[], origin: MoveOrigin): RepertoireEdge[] {
  return replaySan(sans).map((m, i) => edgeFromPlayed(repertoireId, color, m, origin, i + 1));
}

export function indexByFrom(edges: Iterable<RepertoireEdge>): Map<string, RepertoireEdge[]> {
  const map = new Map<string, RepertoireEdge[]>();
  for (const e of edges) {
    const list = map.get(e.fromEpd);
    if (list) list.push(e);
    else map.set(e.fromEpd, [e]);
  }
  return map;
}

export interface TreeNode {
  epd: string;
  fen: string;
  /** One path of SAN moves from the initial position (the shortest found). */
  lineSan: string[];
}

/**
 * Breadth-first walk over the edges from the initial position. Returns every
 * reachable position with its shortest path. `skipEdgeId` walks as if that edge
 * did not exist.
 */
export function walkTree(edges: RepertoireEdge[], skipEdgeId?: string): Map<string, TreeNode> {
  const byFrom = indexByFrom(edges.filter((e) => e.id !== skipEdgeId));
  const rootEpd = epdFromFen(INITIAL_FEN);
  const root: TreeNode = { epd: rootEpd, fen: INITIAL_FEN, lineSan: [] };
  const nodes = new Map<string, TreeNode>([[rootEpd, root]]);
  const queue: TreeNode[] = [root];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const e of byFrom.get(node.epd) ?? []) {
      if (nodes.has(e.toEpd)) continue;
      const played = playUci(node.fen, e.uci);
      if (!played) continue;
      const next: TreeNode = { epd: e.toEpd, fen: played.toFen, lineSan: [...node.lineSan, played.san] };
      nodes.set(e.toEpd, next);
      queue.push(next);
    }
  }
  return nodes;
}

/** EPD of the position after the repertoire's start moves (where extend() begins). */
export function startEpd(rep: Pick<Repertoire, 'startSan'>): string {
  return rep.startSan.length === 0 ? epdFromFen(INITIAL_FEN) : epdFromFen(replaySan(rep.startSan).at(-1)!.toFen);
}

/**
 * Edges to delete when removing `edgeId`: the edge itself and every edge whose
 * position is no longer reachable without it. A position also reachable by
 * another move order (transposition) survives with its subtree.
 */
export function edgesOnlyReachableThrough(edges: RepertoireEdge[], removedEdgeId: string): string[] {
  const remaining = walkTree(edges, removedEdgeId);
  return edges.filter((e) => e.id === removedEdgeId || !remaining.has(e.fromEpd)).map((e) => e.id);
}

export interface CardSync {
  /** New cards and cards whose line or expected move changed. */
  put: TrainingCard[];
  /** Cards whose position no longer has a reachable user move. */
  remove: string[];
}

/**
 * One card per reachable position where the user is to move and the tree has
 * a user move. Existing cards keep their FSRS state unless the expected move
 * changed, which makes it a different question and starts it over.
 */
export function deriveCards(
  rep: Pick<Repertoire, 'id'>,
  edges: RepertoireEdge[],
  existing: TrainingCard[],
  now: number,
): CardSync {
  const nodes = walkTree(edges);
  const byFrom = indexByFrom(edges);
  const existingById = new Map(existing.map((c) => [c.id, c]));
  const wanted = new Set<string>();
  const put: TrainingCard[] = [];

  for (const node of nodes.values()) {
    const userEdge = (byFrom.get(node.epd) ?? []).find((e) => e.side === 'user');
    if (!userEdge) continue;
    const id = cardId(rep.id, node.epd);
    wanted.add(id);
    const old = existingById.get(id);
    if (!old) {
      put.push(newCard(rep.id, node, userEdge, emptyFsrsState(now)));
      continue;
    }
    const moveChanged = old.expectedUci !== userEdge.uci;
    const lineChanged = old.lineSan.join(' ') !== node.lineSan.join(' ') || old.expectedSan !== userEdge.san;
    if (moveChanged) put.push(newCard(rep.id, node, userEdge, emptyFsrsState(now)));
    else if (lineChanged) put.push({ ...old, lineSan: node.lineSan, expectedSan: userEdge.san, fromFen: node.fen });
  }

  const remove = existing.filter((c) => !wanted.has(c.id)).map((c) => c.id);
  return { put, remove };
}

function newCard(repertoireId: string, node: TreeNode, edge: RepertoireEdge, fsrs: FsrsState): TrainingCard {
  return {
    id: cardId(repertoireId, node.epd),
    repertoireId,
    fromEpd: node.epd,
    fromFen: node.fen,
    lineSan: node.lineSan,
    expectedSan: edge.san,
    expectedUci: edge.uci,
    fsrs,
  };
}

/** "3. e5", "3... Nc6", or "the starting position" — for progress messages. */
export function describeLine(lineSan: string[]): string {
  const n = lineSan.length;
  if (n === 0) return 'the starting position';
  const moveNo = Math.ceil(n / 2);
  return n % 2 === 1 ? `${moveNo}. ${lineSan[n - 1]}` : `${moveNo}... ${lineSan[n - 1]}`;
}

/** Strips check, mate and annotation marks and normalizes castling zeros. */
export function normalizeSan(san: string): string {
  return san.trim().replace(/[+#!?]/g, '').replace(/0/g, 'O');
}
