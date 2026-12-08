// Judges a single move with the local engine: how much winning chance it gives
// away versus the engine's best move. Used by Review and Practice to tell a
// "playable" alternative from a real mistake.

import { Chess } from 'chess.js';
import { DEEP_DEPTH } from '@/core/constants';
import type { Engine, MoveJudge, MoveVerdict } from '@/core/contracts';
import type { PositionEval } from '@/core/types';
import { getLogger } from '@/log';
import { throwIfAborted } from './abort';
import { labelMove } from './labels';
import { sideToMove } from './uci';
import { winProbFor } from './winProb';

const log = getLogger('engine');

/** Enough for a few repertoires' worth of positions; verdicts are small. */
export const JUDGE_CACHE_SIZE = 500;

export interface MoveJudgeDeps {
  engine: Engine;
  /** Default DEEP_DEPTH. */
  depth?: number;
  cacheSize?: number;
}

interface Played {
  san: string;
  uci: string;
  toFen: string;
}

function play(fen: string, move: string): Played | undefined {
  const chess = new Chess(fen);
  try {
    const m = chess.move(move.trim());
    return { san: m.san, uci: m.lan, toFen: chess.fen() };
  } catch {
    return undefined;
  }
}

function playUci(fen: string, uci: string): Played | undefined {
  const chess = new Chess(fen);
  try {
    const promotion = uci.length > 4 ? uci.slice(4, 5) : undefined;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(promotion ? { promotion } : {}) });
    return { san: m.san, uci: m.lan, toFen: chess.fen() };
  } catch {
    return undefined;
  }
}

/** Move counters do not change the evaluation, so transpositions share entries. */
function cacheKey(fen: string, uci: string): string {
  return `${fen.trim().split(/\s+/).slice(0, 4).join(' ')}|${uci}`;
}

function hasScore(ev: PositionEval): boolean {
  return ev.cp !== undefined || ev.mate !== undefined;
}

/**
 * The score of the position before a move is the score of the engine's best
 * line, so it stands in for the position after the best move without a search.
 */
function asAfterBest(before: PositionEval, toFen: string): PositionEval {
  const out: PositionEval = { fen: toFen, depth: before.depth };
  if (before.mate !== undefined) out.mate = before.mate;
  else out.cp = before.cp ?? 0;
  return out;
}

/** Small LRU over a Map, whose iteration order is insertion order. */
class Lru<V> {
  private map = new Map<string, V>();
  constructor(private readonly max: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }
  set(key: string, v: V): void {
    this.map.delete(key);
    this.map.set(key, v);
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }
  get size(): number {
    return this.map.size;
  }
}

export function createMoveJudge(deps: MoveJudgeDeps): MoveJudge & { readonly cacheSize: number } {
  const { engine } = deps;
  const depth = deps.depth ?? DEEP_DEPTH;
  const cache = new Lru<MoveVerdict>(deps.cacheSize ?? JUDGE_CACHE_SIZE);
  let ready: Promise<void> | undefined;

  async function evaluate(fen: string, signal: AbortSignal | undefined): Promise<PositionEval> {
    ready ??= engine.init().catch((err: unknown) => {
      // Let a later call retry a failed start instead of failing forever.
      ready = undefined;
      throw err;
    });
    await ready;
    throwIfAborted(signal);
    const ev = await engine.evaluate(fen, { depth, ...(signal ? { signal } : {}) });
    throwIfAborted(signal);
    return ev;
  }

  async function judge(fen: string, san: string, opts: { signal?: AbortSignal } = {}): Promise<MoveVerdict> {
    const { signal } = opts;
    throwIfAborted(signal);
    const played = play(fen, san);
    if (!played) throw new Error(`${san} is not a legal move in this position.`);

    const key = cacheKey(fen, played.uci);
    const hit = cache.get(key);
    if (hit) return hit;

    const t0 = performance.now();
    const color = sideToMove(fen);
    const before = await evaluate(fen, signal);
    const bestMove = before.bestMoveUci ? playUci(fen, before.bestMoveUci) : undefined;

    let after: PositionEval;
    let best: PositionEval;
    let bestSan: string;
    let bestUci: string;
    let engineCalls = 1;
    if (!bestMove) {
      // No best move reported (engine quirk): judge the move on its own, as if it were best.
      after = await evaluate(played.toFen, signal);
      engineCalls++;
      best = after;
      bestSan = played.san;
      bestUci = played.uci;
    } else {
      bestSan = bestMove.san;
      bestUci = bestMove.uci;
      best = hasScore(before) ? asAfterBest(before, bestMove.toFen) : await evaluate(bestMove.toFen, signal);
      if (bestMove.uci === played.uci) {
        after = best;
      } else {
        after = await evaluate(played.toFen, signal);
        engineCalls++;
      }
    }

    const winProbLoss = Math.max(0, winProbFor(best, color) - winProbFor(after, color));
    const verdict: MoveVerdict = {
      san: played.san,
      uci: played.uci,
      winProbLoss,
      label: labelMove(winProbLoss, played.uci, bestUci),
      bestSan,
      bestUci,
      after,
      best,
    };
    cache.set(key, verdict);
    log.debug('judge.done', `Judged ${played.san}: ${verdict.label}.`, {
      ms: Math.round(performance.now() - t0),
      label: verdict.label,
      winProbLoss: Math.round(winProbLoss * 1000) / 1000,
      engineCalls,
    });
    return verdict;
  }

  return {
    judge,
    get cacheSize() {
      return cache.size;
    },
  };
}
