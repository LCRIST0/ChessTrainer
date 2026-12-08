// Pure helpers for the opening trainer screens: positions, SAN handling,
// repertoire trees and the sentences shown to the user.

import { Chess } from 'chess.js';
import type { CurrentRatings } from '@/core/rules';
import type { ResultCounts } from '@/core/contracts';
import type { Color, RepertoireEdge, TimeClass } from '@/core/types';
import { DAY_MS } from '@/core/constants';

export const START_FEN = new Chess().fen();

/** First four FEN fields, the same key the storage uses (chess.js only sets e.p. when a capture is legal). */
export function epdOf(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export const START_EPD = epdOf(START_FEN);

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'black' : 'white';
}

export interface PlayedMove {
  san: string;
  uci: string;
  from: string;
  to: string;
  fen: string;
}

/** Strips check, mate and annotation glyphs so "Nf3+" matches "Nf3". */
export function normalizeSan(san: string): string {
  return san.trim().replace(/[+#!?]+$/g, '');
}

export function sameSan(a: string, b: string): boolean {
  return normalizeSan(a) === normalizeSan(b);
}

function toPlayed(chess: Chess, move: { san: string; from: string; to: string; promotion?: string }): PlayedMove {
  return { san: move.san, from: move.from, to: move.to, uci: `${move.from}${move.to}${move.promotion ?? ''}`, fen: chess.fen() };
}

/**
 * Plays a typed move: SAN ("Nf3", "exd5", "O-O"), lenient SAN ("nf3", "0-0")
 * or UCI ("g1f3"). Returns undefined when it is not legal here.
 */
export function playTyped(fen: string, input: string): PlayedMove | undefined {
  const text = normalizeSan(input).replace(/0/g, 'O');
  if (!text) return undefined;
  const attempts = [text, text.charAt(0).toUpperCase() + text.slice(1)];
  for (const attempt of attempts) {
    const chess = new Chess(fen);
    try {
      const move = chess.move(attempt, { strict: false });
      return toPlayed(chess, move);
    } catch {
      // try the next spelling
    }
  }
  const uci = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(input.trim());
  if (uci) return playSquares(fen, uci[1]!.toLowerCase(), uci[2]!.toLowerCase(), uci[3]?.toLowerCase());
  return undefined;
}

/** Plays a move given by squares (drag or click); pawns promote to a queen unless told otherwise. */
export function playSquares(fen: string, from: string, to: string, promotion = 'q'): PlayedMove | undefined {
  const chess = new Chess(fen);
  try {
    const move = chess.move({ from, to, promotion });
    return toPlayed(chess, move);
  } catch {
    return undefined;
  }
}

/** Squares the piece on `square` can move to, for click-to-move highlights. */
export function targetsFrom(fen: string, square: string): string[] {
  const chess = new Chess(fen);
  try {
    return chess.moves({ square: square as never, verbose: true }).map((m) => m.to);
  } catch {
    return [];
  }
}

/** "1. e4 c6 2. d4 d5". A line starting on Black's move begins "1... c6". */
export function formatLine(sanMoves: readonly string[], firstPly = 1): string {
  return sanMoves
    .map((san, i) => {
      const ply = firstPly + i;
      const n = Math.ceil(ply / 2);
      if (ply % 2 === 1) return `${n}. ${san}`;
      return i === 0 ? `${n}... ${san}` : san;
    })
    .join(' ');
}

/** "4.Bf5" for White's ply, "4...Bf5" for Black's. */
export function plyLabel(ply: number, san: string): string {
  const n = Math.ceil(ply / 2);
  return ply % 2 === 1 ? `${n}.${san}` : `${n}...${san}`;
}

/** The color that plays the last move of a line, a sensible default when adding a named opening. */
export function colorOfLastMove(sanMoves: readonly string[]): Color {
  return sanMoves.length % 2 === 1 ? 'white' : 'black';
}

type WarnedEdge = Pick<RepertoireEdge, 'ply' | 'san' | 'engineWarning'>;

/** "You usually play 4...Bf5?! here; the engine prefers 4...Nd7 (−8%)" */
export function warningText(edge: WarnedEdge): string | undefined {
  const w = edge.engineWarning;
  if (!w) return undefined;
  const pct = Math.max(1, Math.round(w.winProbLoss * 100));
  return `You usually play ${plyLabel(edge.ply, edge.san)}?! here; the engine prefers ${plyLabel(edge.ply, w.betterSan)} (−${pct}%)`;
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** "Score 57% in 14 games" with the sample size, so a 100% from 2 games is read for what it is. */
export function scoreText(r: ResultCounts): string {
  return `Score ${percent(r.score)} in ${r.games} ${r.games === 1 ? 'game' : 'games'}`;
}

// ---------- build rating ----------

export const BUILD_TIME_CLASSES: readonly TimeClass[] = ['bullet', 'blitz', 'rapid', 'classical'];
export const FALLBACK_RATING = 1500;

/** The user's rating for a time class: Lichess pool first (the explorer uses Lichess ratings), else Chess.com. */
export function ratingFor(ratings: CurrentRatings, timeClass: TimeClass): { rating: number; site: 'lichess' | 'chesscom' } | undefined {
  const lichess = ratings.get(`lichess:${timeClass}`);
  if (lichess !== undefined) return { rating: lichess, site: 'lichess' };
  const chesscom = ratings.get(`chesscom:${timeClass}`);
  if (chesscom !== undefined) return { rating: chesscom, site: 'chesscom' };
  return undefined;
}

/** Blitz when the user has a blitz rating (the most common pool), else the first time class they have one in. */
export function defaultTimeClass(ratings: CurrentRatings): TimeClass {
  if (ratingFor(ratings, 'blitz')) return 'blitz';
  return BUILD_TIME_CLASSES.find((tc) => ratingFor(ratings, tc)) ?? 'blitz';
}

// ---------- repertoire tree ----------

export interface TreeMove {
  edge: RepertoireEdge;
  /** FEN after the move, for the board. */
  toFen: string;
}

export interface RepertoireTree {
  /** Moves by the EPD they are played from: the user's move first, then opponent moves by share. */
  children: Map<string, TreeMove[]>;
  byId: Map<string, TreeMove>;
}

function fenAfter(fromFen: string, uci: string): string {
  const chess = new Chess(fromFen);
  try {
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    // An edge we cannot replay keeps its source position on the board.
  }
  return chess.fen();
}

export function buildTree(edges: readonly RepertoireEdge[]): RepertoireTree {
  const children = new Map<string, TreeMove[]>();
  const byId = new Map<string, TreeMove>();
  for (const edge of edges) {
    const move = { edge, toFen: fenAfter(edge.fromFen, edge.uci) };
    byId.set(edge.id, move);
    const list = children.get(edge.fromEpd) ?? [];
    list.push(move);
    children.set(edge.fromEpd, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => {
      if (a.edge.side !== b.edge.side) return a.edge.side === 'user' ? -1 : 1;
      return (b.edge.share ?? -1) - (a.edge.share ?? -1) || a.edge.san.localeCompare(b.edge.san);
    });
  }
  return { children, byId };
}

/** SAN path from the start to the given edge (inclusive), following the first route found. */
export function pathTo(tree: RepertoireTree, edgeId: string): string[] | undefined {
  const target = tree.byId.get(edgeId);
  if (!target) return undefined;
  const seen = new Set<string>();
  const walk = (epd: string, path: string[]): string[] | undefined => {
    if (seen.has(epd)) return undefined;
    seen.add(epd);
    for (const m of tree.children.get(epd) ?? []) {
      const next = [...path, m.edge.san];
      if (m.edge.id === edgeId) return next;
      const found = walk(m.edge.toEpd, next);
      if (found) return found;
    }
    return undefined;
  };
  return walk(START_EPD, []);
}

// ---------- time ----------

/** "in 5 minutes", "in 3 hours", "tomorrow", "in 4 days". */
export function formatDueIn(due: number, now: number): string {
  const ms = due - now;
  if (ms <= 60_000) return 'in a minute';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} minutes`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 24) return hours === 1 ? 'in an hour' : `in ${hours} hours`;
  const days = Math.round(ms / DAY_MS);
  return days <= 1 ? 'tomorrow' : `in ${days} days`;
}

export function isAbort(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * A run of moves shown inline, splitting into variations where a position has
 * several moves. Computed up front (not during render) so transpositions are
 * cut once and the result is stable under StrictMode's double render.
 */
export interface TreeLine {
  moves: TreeMove[];
  branches: TreeLine[];
  /** The line reaches a position already shown elsewhere in the tree. */
  transposes: boolean;
}

export function layoutTree(tree: RepertoireTree, fromEpd = START_EPD): TreeLine {
  const seen = new Set<string>();
  const lineFrom = (epd: string): TreeLine => {
    const line: TreeLine = { moves: [], branches: [], transposes: false };
    let current = epd;
    for (;;) {
      const kids = tree.children.get(current) ?? [];
      if (kids.length === 0) return line;
      if (seen.has(current)) {
        line.transposes = true;
        return line;
      }
      seen.add(current);
      if (kids.length === 1) {
        line.moves.push(kids[0]!);
        current = kids[0]!.edge.toEpd;
        continue;
      }
      line.branches = kids.map((k) => {
        const rest = lineFrom(k.edge.toEpd);
        return { ...rest, moves: [k, ...rest.moves] };
      });
      return line;
    }
  };
  return lineFrom(fromEpd);
}

type LineEdgeLike = Pick<RepertoireEdge, 'fromEpd' | 'toEpd' | 'san' | 'side' | 'share'>;

/** The user's move, then the most common reply, from the start: the line a name like "Caro-Kann" stands for. */
export function mainLineOf(edges: readonly LineEdgeLike[], maxPlies = 16): string[] {
  const from = new Map<string, LineEdgeLike[]>();
  for (const e of edges) from.set(e.fromEpd, [...(from.get(e.fromEpd) ?? []), e]);
  const out: string[] = [];
  const seen = new Set<string>();
  let epd = START_EPD;
  while (out.length < maxPlies && !seen.has(epd)) {
    seen.add(epd);
    const kids = from.get(epd) ?? [];
    const next = kids.find((e) => e.side === 'user') ?? [...kids].sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0];
    if (!next) break;
    out.push(next.san);
    epd = next.toEpd;
  }
  return out;
}
