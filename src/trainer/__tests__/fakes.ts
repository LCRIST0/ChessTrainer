import type {
  Engine,
  EvaluateOptions,
  ExplorerClient,
  ExplorerMove,
  ExplorerQuery,
  ExplorerResult,
  GuideLibrary,
  MoveJudge,
  MoveVerdict,
  RepertoireStore,
} from '@/core/contracts';
import type { OpeningGuide, PositionEval, Repertoire, RepertoireEdge, ReviewLog, TrainingCard, UncoveredReply } from '@/core/types';
import { labelMove } from '@/engine/labels';
import { epdFromFen, playMove, replaySan, INITIAL_FEN } from '../tree';

/** In-memory RepertoireStore with the contract's semantics. */
export class MemoryRepertoireStore implements RepertoireStore {
  reps = new Map<string, Repertoire>();
  edges = new Map<string, RepertoireEdge>();
  cards = new Map<string, TrainingCard>();
  logs: ReviewLog[] = [];
  uncovered = new Map<string, UncoveredReply>();
  private nextLogId = 1;

  async listRepertoires() {
    return [...this.reps.values()];
  }
  async getRepertoire(id: string) {
    return this.reps.get(id);
  }
  async saveRepertoire(r: Repertoire) {
    this.reps.set(r.id, structuredClone(r));
  }
  async deleteRepertoire(id: string) {
    this.reps.delete(id);
    for (const [k, e] of this.edges) if (e.repertoireId === id) this.edges.delete(k);
    const cardIds = new Set<string>();
    for (const [k, c] of this.cards) if (c.repertoireId === id) (cardIds.add(k), this.cards.delete(k));
    this.logs = this.logs.filter((l) => !cardIds.has(l.cardId));
    for (const [k, u] of this.uncovered) if (u.repertoireId === id) this.uncovered.delete(k);
  }
  async listEdges(repertoireId: string) {
    return [...this.edges.values()].filter((e) => e.repertoireId === repertoireId).map((e) => structuredClone(e));
  }
  async putEdges(edges: RepertoireEdge[]) {
    for (const e of edges) this.edges.set(e.id, structuredClone(e));
  }
  async deleteEdges(ids: string[]) {
    for (const id of ids) this.edges.delete(id);
  }
  async listCards(filter?: { repertoireId?: string; dueBefore?: number }) {
    return [...this.cards.values()]
      .filter((c) => !filter?.repertoireId || c.repertoireId === filter.repertoireId)
      .filter((c) => filter?.dueBefore === undefined || c.fsrs.due <= filter.dueBefore)
      .map((c) => structuredClone(c));
  }
  async putCards(cards: TrainingCard[]) {
    for (const c of cards) this.cards.set(c.id, structuredClone(c));
  }
  async deleteCards(ids: string[]) {
    for (const id of ids) this.cards.delete(id);
  }
  async addReviewLog(log: ReviewLog) {
    this.logs.push({ ...log, id: this.nextLogId++ });
  }
  async listReviewLogs(filter?: { cardId?: string; since?: number }) {
    return this.logs
      .filter((l) => !filter?.cardId || l.cardId === filter.cardId)
      .filter((l) => filter?.since === undefined || l.at >= filter.since)
      .map((l) => ({ ...l }));
  }
  async putUncovered(replies: UncoveredReply[]) {
    for (const u of replies) this.uncovered.set(u.id, { ...u });
  }
  async listUncovered(repertoireId?: string) {
    return [...this.uncovered.values()].filter((u) => !repertoireId || u.repertoireId === repertoireId);
  }
  async deleteUncovered(ids: string[]) {
    for (const id of ids) this.uncovered.delete(id);
  }
}

export interface MoveStat {
  san: string;
  games: number;
  /** User-agnostic result split; defaults to an even 40/20/40. */
  white?: number;
  draws?: number;
  black?: number;
}

/** Explorer answers scripted per position (by the SAN line leading to it). */
export class FakeExplorer implements ExplorerClient {
  private answers = new Map<string, ExplorerResult>();
  queries: ExplorerQuery[] = [];
  /** Answer for positions without a script. */
  fallback: ExplorerResult = { moves: [], totalGames: 0, fromCache: false, fetchedAt: 0 };
  failWith?: Error;
  onQuery?: (q: ExplorerQuery) => void;

  set(line: string[], moves: MoveStat[], totalGames?: number): this {
    const fen = line.length ? replaySan(line).at(-1)!.toFen : INITIAL_FEN;
    const explorerMoves: ExplorerMove[] = moves.map((m) => {
      const played = playMove(fen, m.san);
      if (!played) throw new Error(`bad scripted move ${m.san}`);
      const white = m.white ?? Math.round(m.games * 0.4);
      const draws = m.draws ?? Math.round(m.games * 0.2);
      const black = m.black ?? m.games - white - draws;
      return { san: played.san, uci: played.uci, white, draws, black, games: m.games };
    });
    const total = totalGames ?? explorerMoves.reduce((s, m) => s + m.games, 0);
    this.answers.set(epdFromFen(fen), { moves: explorerMoves, totalGames: total, fromCache: false, fetchedAt: 0 });
    return this;
  }

  hasToken() {
    return true;
  }
  setToken() {}
  async testToken() {
    return true;
  }
  async query(q: ExplorerQuery, signal?: AbortSignal): Promise<ExplorerResult> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    this.queries.push(q);
    this.onQuery?.(q);
    if (this.failWith) throw this.failWith;
    return this.answers.get(epdFromFen(q.fen)) ?? this.fallback;
  }
}

/** Engine with scripted evaluations per position; unscripted positions are 0.00 with no best move. */
export class ScriptedEngine implements Engine {
  readonly id = 'scripted';
  private evals = new Map<string, { cp?: number; mate?: number; best?: string }>();
  calls: { fen: string; depth: number }[] = [];
  inits = 0;

  /** cp is White's view; best is a SAN move from that position. */
  set(line: string[], ev: { cp?: number; mate?: number; best?: string }): this {
    const fen = line.length ? replaySan(line).at(-1)!.toFen : INITIAL_FEN;
    const best = ev.best ? playMove(fen, ev.best)?.uci : undefined;
    this.evals.set(epdFromFen(fen), { ...ev, ...(best ? { best } : {}) });
    return this;
  }

  async init() {
    this.inits++;
  }
  async evaluate(fen: string, opts: EvaluateOptions): Promise<PositionEval> {
    this.calls.push({ fen, depth: opts.depth });
    const ev = this.evals.get(epdFromFen(fen)) ?? {};
    const out: PositionEval = { fen, depth: opts.depth };
    if (ev.mate !== undefined) out.mate = ev.mate;
    else out.cp = ev.cp ?? 0;
    if (ev.best) out.bestMoveUci = ev.best;
    return out;
  }
  terminate() {}
}

export function fenAfter(line: string[]): string {
  return line.length ? replaySan(line).at(-1)!.toFen : INITIAL_FEN;
}

export function epdAfter(line: string[]): string {
  return epdFromFen(fenAfter(line));
}

/** Judge with a scripted loss per played SAN; unscripted moves lose nothing. */
export class FakeJudge implements MoveJudge {
  losses = new Map<string, number>();
  calls: { fen: string; san: string; signal?: AbortSignal }[] = [];
  failWith?: Error;

  loss(san: string, winProbLoss: number): this {
    this.losses.set(san, winProbLoss);
    return this;
  }

  async judge(fen: string, san: string, opts: { signal?: AbortSignal } = {}): Promise<MoveVerdict> {
    this.calls.push({ fen, san, ...(opts.signal ? { signal: opts.signal } : {}) });
    if (this.failWith) throw this.failWith;
    const m = playMove(fen, san);
    if (!m) throw new Error(`${san} is not a legal move in this position.`);
    const winProbLoss = this.losses.get(m.san) ?? 0;
    const ev: PositionEval = { fen: m.toFen, cp: 0, depth: 1 };
    return { san: m.san, uci: m.uci, winProbLoss, label: labelMove(winProbLoss, m.uci), bestSan: '?', bestUci: '?', after: ev, best: ev };
  }
}

/** Guides that explain scripted (epd, san) pairs. */
export class FakeGuides implements GuideLibrary {
  whys = new Map<string, string>();
  calls: { fromEpd: string; san: string }[] = [];

  explainAt(line: string[], san: string, why: string): this {
    this.whys.set(`${epdAfter(line)}|${san}`, why);
    return this;
  }
  async list(): Promise<OpeningGuide[]> {
    return [];
  }
  async get(): Promise<OpeningGuide | undefined> {
    return undefined;
  }
  async forRepertoire(): Promise<OpeningGuide | undefined> {
    return undefined;
  }
  async explain(fromEpd: string, san: string) {
    this.calls.push({ fromEpd, san });
    const why = this.whys.get(`${fromEpd}|${san}`);
    return why ? { why, guideId: 'fake-guide' } : undefined;
  }
}
