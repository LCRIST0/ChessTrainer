// In-memory opening-trainer services for demo mode and UI tests. They keep the
// contract shapes exact (edges, cards, FSRS state) but use simple rules: the
// explorer is a deterministic fake, scheduling is a few fixed intervals.

import { Chess } from 'chess.js';
import {
  DAY_MS,
  DETECT_MIN_REPLY_SHARE,
  LABEL_THRESHOLDS,
  MIN_PATTERN_OCCURRENCES,
  NEW_CARDS_PER_DAY,
  REPERTOIRE_COVERAGE,
  REPERTOIRE_MAX_MOVES,
} from '@/core/constants';
import type {
  BuildOptions,
  DetectedLine,
  ExplorerClient,
  ExplorerMove,
  ExplorerQuery,
  ExplorerResult,
  GameFeedback,
  GameRepository,
  GuideLibrary,
  MoveJudge,
  MoveVerdict,
  OpeningCatalog,
  OpeningSuggestion,
  RepertoireBuilder,
  RepertoireDiscovery,
  RepertoireStore,
  ResultCounts,
  TrainingService,
  TrainingSummary,
} from '@/core/contracts';
import type {
  Color,
  FsrsState,
  Game,
  MoveEval,
  Repertoire,
  RepertoireEdge,
  ReviewGrade,
  ReviewLog,
  TrainingCard,
  UncoveredReply,
} from '@/core/types';
import { hash } from './buildFixtures';
import { catalogEntries, createMockCatalog, findOpening } from './openingCatalog';
import { START_EPD, START_FEN, epdOf, formatLine, playSquares, playTyped, sameSan, sideToMove } from '../lib/openings';

export interface TrainerMockOptions {
  repo: GameRepository;
  now: number;
  /** Simulated explorer latency per request. */
  explorerDelayMs?: number;
  /** Pretend a Lichess token is already saved. */
  token?: string | null;
  /** Start with three repertoires, some cards studied and one missed in a game. */
  seed?: boolean;
  /** Used by reviews to judge a non-repertoire move and explain the repertoire move. */
  learn?: { judge: MoveJudge; guides: GuideLibrary };
}

export interface TrainerMocks {
  catalog: OpeningCatalog;
  explorer: ExplorerClient;
  repertoires: RepertoireStore;
  discovery: RepertoireDiscovery;
  builder: RepertoireBuilder;
  training: TrainingService;
  /** Resolves once the seed data is in place. */
  ready: Promise<void>;
  /** What a replaced repertoire move lost, so the mock judge agrees with the repertoire's own record. */
  knownLoss(fromEpd: string, san: string): { winProbLoss: number; bestSan: string } | undefined;
}

/** Mock tokens look like real Lichess personal tokens. */
export const MOCK_TOKEN_PATTERN = /^lip_\w{4,}$/;

const abortError = () => new DOMException('The request was cancelled.', 'AbortError');

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function plyOfFen(fen: string): number {
  const parts = fen.split(' ');
  const full = Number(parts[5] ?? 1);
  return (full - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
}

function results(games: readonly Game[]): ResultCounts {
  const wins = games.filter((g) => g.result === 'win').length;
  const draws = games.filter((g) => g.result === 'draw').length;
  const losses = games.length - wins - draws;
  return { games: games.length, wins, draws, losses, score: games.length ? (wins + draws / 2) / games.length : 0 };
}

// ---------- explorer ----------

/** Main lines past the catalog's named positions, so demo repertoires read like real theory. */
const EXTRA_THEORY: readonly string[] = [
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Nd7 O-O Ne7 c4 dxc4',
  'e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6 Nge2 c5 h4 h5 Nf4 Bh7',
  'e4 c6 d4 d5 e5 Bf5 c3 e6 Be2 Nd7 Nf3 Ne7 O-O Bg6 Nbd2 h6',
  'e4 c6 d4 d5 e5 c5 dxc5 Nc6 Nf3 Bg4 Bb5 Qa5+ Nc3 e6 Be3 Nge7',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 c3 Na5 Bb5 a6',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5',
  'd4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3 b6',
];

/** Rough "looks like a real move" score for positions the theory tables do not cover. */
function plausibility(m: { piece: string; flags: string; from: string; to: string; captured?: string; san: string }, ply: number): number {
  let score = 0;
  if (m.flags.includes('k') || m.flags.includes('q')) score += 70;
  if (m.captured) score += 25;
  if (m.san.includes('+')) score -= 15;
  if (ply < 20) {
    if (m.piece === 'q') score -= 50;
    if (m.piece === 'k' && !m.flags.includes('k') && !m.flags.includes('q')) score -= 70;
    if (m.piece === 'r') score -= 20;
    if ((m.piece === 'n' || m.piece === 'b') && /[18]$/.test(m.from)) score += 40;
    if (m.piece === 'p' && /^[cde]/.test(m.from)) score += 20;
    if (m.piece === 'p' && /^[abgh]/.test(m.from)) score -= 15;
  }
  return score;
}

let catalogNext: Map<string, Map<string, number>> | undefined;
/** Next moves of every known line by position, so the fake explorer favors real theory. */
function theoryMoves(): Map<string, Map<string, number>> {
  if (catalogNext) return catalogNext;
  catalogNext = new Map();
  const lines = [...catalogEntries().map((e) => e.sanMoves), ...EXTRA_THEORY.map((l) => l.split(' '))];
  for (const sanMoves of lines) {
    const chess = new Chess();
    for (const san of sanMoves) {
      const key = epdOf(chess.fen());
      const counts = catalogNext.get(key) ?? new Map<string, number>();
      counts.set(san, (counts.get(san) ?? 0) + 1);
      catalogNext.set(key, counts);
      chess.move(san);
    }
  }
  return catalogNext;
}

/** Known theory moves at a position with how many lines use them, for the mock engine judge. */
export function theoryAt(epd: string): ReadonlyMap<string, number> | undefined {
  return theoryMoves().get(epd);
}

/** Deterministic, plausible explorer answer: theory first, a steep popularity curve, fewer games deeper in. */
export function fakeExplorerAnswer(q: ExplorerQuery, fetchedAt = Date.now()): ExplorerResult {
  const chess = new Chess(q.fen);
  const theory = theoryMoves().get(epdOf(q.fen));
  const ply = plyOfFen(q.fen);
  const ranked = chess
    .moves({ verbose: true })
    .map((m) => ({
      m,
      weight: (theory?.has(m.san) ? 1000 + 100 * theory.get(m.san)! : 0) + plausibility(m, ply) + (hash(`${epdOf(q.fen)}|${m.san}`) % 60),
    }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);
  const totalGames = Math.max(40, Math.round(400_000 / Math.pow(ply + 1, 1.8)));
  const top = 0.55 + (hash(q.fen) % 26) / 100;
  let rest = 1 - top;
  const moves: ExplorerMove[] = ranked.map(({ m }, i) => {
    let share = top;
    if (i > 0) {
      share = i === ranked.length - 1 ? rest : rest / 2;
      rest -= share;
    }
    const games = Math.max(1, Math.round(totalGames * share));
    const h = hash(`${q.fen}|${m.san}|wdl`);
    const draws = Math.round(games * (0.04 + (h % 6) / 100));
    const white = Math.round((games - draws) * (0.45 + (h % 9) / 100));
    return {
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      white,
      draws,
      black: games - draws - white,
      games,
      averageRating: Math.round(q.rating + ((h % 81) - 40)),
    };
  });
  return { moves, totalGames: moves.reduce((s, m) => s + m.games, 0), fromCache: false, fetchedAt };
}

function createExplorer(delayMs: number, initialToken: string | null): ExplorerClient {
  let token = initialToken;
  const cache = new Map<string, ExplorerResult>();
  return {
    hasToken: () => token !== null,
    setToken(next) {
      token = next?.trim() || null;
    },
    async testToken(candidate) {
      await sleep(delayMs * 3);
      return MOCK_TOKEN_PATTERN.test(candidate.trim());
    },
    async query(q, signal) {
      if (!token) throw new Error('The opening explorer needs your Lichess token. Add it in Connect.');
      const key = `${epdOf(q.fen)}|${Math.round(q.rating / 200)}|${q.timeClass ?? ''}`;
      const hit = cache.get(key);
      if (hit) return { ...hit, fromCache: true };
      await sleep(delayMs, signal);
      const answer = fakeExplorerAnswer(q);
      cache.set(key, answer);
      return answer;
    },
  };
}

// ---------- store ----------

interface Tables {
  reps: Map<string, Repertoire>;
  edges: Map<string, RepertoireEdge>;
  cards: Map<string, TrainingCard>;
  logs: ReviewLog[];
  uncovered: Map<string, UncoveredReply>;
}

function createStore(t: Tables): RepertoireStore {
  const forRep = <T extends { repertoireId: string }>(map: Map<string, T>, id: string) =>
    [...map.values()].filter((v) => v.repertoireId === id);
  return {
    async listRepertoires() {
      return [...t.reps.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async getRepertoire(id) {
      return t.reps.get(id);
    },
    async saveRepertoire(r) {
      t.reps.set(r.id, r);
    },
    async deleteRepertoire(id) {
      t.reps.delete(id);
      const cardIds = new Set(forRep(t.cards, id).map((c) => c.id));
      for (const e of forRep(t.edges, id)) t.edges.delete(e.id);
      for (const c of cardIds) t.cards.delete(c);
      for (const u of forRep(t.uncovered, id)) t.uncovered.delete(u.id);
      t.logs = t.logs.filter((l) => !cardIds.has(l.cardId));
    },
    async listEdges(repertoireId) {
      return forRep(t.edges, repertoireId);
    },
    async putEdges(edges) {
      for (const e of edges) t.edges.set(e.id, e);
    },
    async deleteEdges(ids) {
      for (const id of ids) t.edges.delete(id);
    },
    async listCards(filter = {}) {
      return [...t.cards.values()].filter(
        (c) =>
          (filter.repertoireId === undefined || c.repertoireId === filter.repertoireId) &&
          (filter.dueBefore === undefined || c.fsrs.due < filter.dueBefore),
      );
    },
    async putCards(cards) {
      for (const c of cards) t.cards.set(c.id, c);
    },
    async deleteCards(ids) {
      for (const id of ids) t.cards.delete(id);
    },
    async addReviewLog(log) {
      t.logs.push({ ...log, id: t.logs.length + 1 });
    },
    async listReviewLogs(filter = {}) {
      return t.logs.filter(
        (l) => (filter.cardId === undefined || l.cardId === filter.cardId) && (filter.since === undefined || l.at >= filter.since),
      );
    },
    async putUncovered(replies) {
      for (const r of replies) t.uncovered.set(r.id, r);
    },
    async listUncovered(repertoireId) {
      return [...t.uncovered.values()].filter((u) => repertoireId === undefined || u.repertoireId === repertoireId);
    },
    async deleteUncovered(ids) {
      for (const id of ids) t.uncovered.delete(id);
    },
  };
}

// ---------- discovery ----------

type LineEdge = DetectedLine['edges'][number];

function mostCommon<T>(items: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const i of items) counts.set(i, (counts.get(i) ?? 0) + 1);
  let best: T | undefined;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

function sanFromUci(fen: string, uci: string | undefined): string | undefined {
  if (!uci) return undefined;
  return playSquares(fen, uci.slice(0, 2), uci.slice(2, 4), uci[4] ?? 'q')?.san;
}

/** Builds one detected line from games that share their first user move. */
function detectLine(color: Color, games: Game[], evals: Map<string, MoveEval[]>): DetectedLine {
  const edges: LineEdge[] = [];
  const maxPlies = REPERTOIRE_MAX_MOVES * 2;
  const seen = new Set<string>();

  const walk = (fen: string, here: Game[], ply: number, isRoot: boolean) => {
    const epd = epdOf(fen);
    if (ply >= maxPlies || here.length === 0 || seen.has(epd)) return;
    seen.add(epd);
    const bySan = new Map<string, Game[]>();
    for (const g of here) {
      const san = g.sanMoves[ply];
      if (!san) continue;
      bySan.set(san, [...(bySan.get(san) ?? []), g]);
    }
    const userTurn = sideToMove(fen) === color;
    if (userTurn) {
      if (!isRoot && here.length < MIN_PATTERN_OCCURRENCES) return;
      const [san, followers] = [...bySan].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
      const played = san ? playTyped(fen, san) : undefined;
      if (!played || !followers) return;
      const losses = followers.flatMap((g) => {
        const m = evals.get(g.id)?.[ply];
        return m ? [m] : [];
      });
      const avgLoss = losses.length ? losses.reduce((s, m) => s + m.winProbLoss, 0) / losses.length : 0;
      // Fixture "best moves" are random legal moves; theory reads better in the demo.
      const theory = fakeExplorerAnswer({ fen, rating: 1500 }).moves.find((m) => !sameSan(m.san, played?.san ?? ''))?.san;
      const betterSan = theory ?? sanFromUci(fen, mostCommon(losses.map((m) => m.before.bestMoveUci)));
      const edge: LineEdge = {
        fromEpd: epd,
        fromFen: fen,
        toEpd: epdOf(played.fen),
        san: played.san,
        uci: played.uci,
        ply: ply + 1,
        side: 'user',
        origin: 'games',
      };
      if (avgLoss >= LABEL_THRESHOLDS.inaccuracy && betterSan && !sameSan(betterSan, played.san)) {
        edge.engineWarning = { winProbLoss: avgLoss, betterSan };
      }
      edges.push(edge);
      walk(played.fen, followers, ply + 1, false);
      return;
    }
    const total = [...bySan.values()].reduce((s, g) => s + g.length, 0);
    for (const [san, followers] of [...bySan].sort((a, b) => b[1].length - a[1].length)) {
      const share = followers.length / total;
      if (share < DETECT_MIN_REPLY_SHARE) continue;
      const played = playTyped(fen, san);
      if (!played) continue;
      edges.push({
        fromEpd: epd,
        fromFen: fen,
        toEpd: epdOf(played.fen),
        san: played.san,
        uci: played.uci,
        ply: ply + 1,
        side: 'opponent',
        origin: 'games',
        share,
      });
      walk(played.fen, followers, ply + 1, isRoot);
    }
  };
  walk(START_FEN, games, 0, true);

  // Name: deepest catalog opening on the main line (the user's move, then the most common reply).
  const byEpd = new Map(catalogEntries().map((e) => [e.epd, e]));
  let named = byEpd.get(START_EPD);
  let epd = START_EPD;
  for (let guard = 0; guard < maxPlies; guard++) {
    const next = edges.find((e) => e.fromEpd === epd);
    if (!next) break;
    epd = next.toEpd;
    named = byEpd.get(epd) ?? named;
  }
  const name = named?.name ?? mostCommon(games.map((g) => g.openingName).filter((n): n is string => Boolean(n)));
  return {
    color,
    family: name ? name.split(':')[0]!.trim() : 'Unknown',
    name,
    eco: named?.eco ?? mostCommon(games.map((g) => g.eco).filter((e): e is string => Boolean(e))),
    games: games.length,
    results: results(games),
    edges,
  };
}

function createDiscovery(repo: GameRepository, now: number): RepertoireDiscovery {
  const detect = async (color: Color): Promise<DetectedLine[]> => {
    const games = (await repo.getAnalyzedWindow(now)).filter((g) => g.playerColor === color && g.sanMoves.length > 1);
    const groups = new Map<string, Game[]>();
    for (const g of games) {
      // A line starts at the user's first move: White's 1st, or Black's reply to a given 1st move.
      const key = color === 'white' ? g.sanMoves[0]! : `${g.sanMoves[0]} ${g.sanMoves[1]}`;
      groups.set(key, [...(groups.get(key) ?? []), g]);
    }
    const evals = new Map<string, MoveEval[]>();
    for (const g of games) {
      const moves = (await repo.getAnalysis(g.id))?.moves;
      if (moves) evals.set(g.id, moves);
    }
    return [...groups.values()]
      .filter((list) => list.length >= MIN_PATTERN_OCCURRENCES)
      .map((list) => detectLine(color, list, evals))
      .sort((a, b) => b.games - a.games);
  };

  const startOf = (line: DetectedLine): string[] => {
    if (line.name) {
      const entry = catalogEntries().find((e) => e.name === line.name);
      if (entry) return entry.sanMoves;
    }
    return line.edges.slice(0, 2).map((e) => e.san);
  };

  return {
    detectFromGames: detect,
    async suggestions() {
      const lines = [...(await detect('white')), ...(await detect('black'))];
      const out: OpeningSuggestion[] = [];
      for (const color of ['white', 'black'] as const) {
        for (const line of lines.filter((l) => l.color === color).slice(0, 2)) {
          out.push({
            kind: 'most_played',
            color,
            family: line.family,
            name: line.name ?? line.family,
            eco: line.eco,
            startSan: startOf(line),
            games: line.games,
            score: line.results.score,
            reason: `You played this in ${line.games} games as ${color === 'white' ? 'White' : 'Black'}; knowing it well pays off often.`,
          });
        }
      }
      for (const line of lines.filter((l) => l.games >= 5 && l.results.score < 0.45).sort((a, b) => a.results.score - b.results.score).slice(0, 3)) {
        out.push({
          kind: 'needs_work',
          color: line.color,
          family: line.family,
          name: line.name ?? line.family,
          eco: line.eco,
          startSan: startOf(line),
          games: line.games,
          score: line.results.score,
          reason: `You scored ${Math.round(line.results.score * 100)}% in ${line.games} games here; a prepared line would help most.`,
        });
      }
      const starters: [Color, string, string][] = [
        ['white', 'Italian Game: Giuoco Piano', 'A classic start with little theory: develop fast, castle, and aim at f7.'],
        ['white', "Queen's Pawn Game: London System", 'The same setup against almost anything, so there is little to memorize.'],
        ['black', 'Caro-Kann Defense', 'A solid answer to 1.e4 with clear plans and few early traps.'],
        ['black', "Queen's Gambit Declined", 'A sound, classical answer to 1.d4 that keeps a firm grip on the center.'],
      ];
      for (const [color, name, reason] of starters) {
        const entry = findOpening(name);
        out.push({ kind: 'starter', color, family: entry.family, name, eco: entry.eco, startSan: entry.sanMoves, reason });
      }
      return out;
    },
  };
}

// ---------- builder ----------

export function newFsrs(now: number): FsrsState {
  return { due: now, stability: 0, difficulty: 0, elapsedDays: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, state: 0 };
}

type QueryFn = (q: ExplorerQuery, signal?: AbortSignal) => Promise<ExplorerResult>;

let repCounter = 0;

/** A flagged move from the user's games becomes the engine's better move, remembering what it replaced. */
function replaceFlagged(edge: RepertoireEdge): RepertoireEdge {
  const warning = edge.engineWarning;
  if (edge.side !== 'user' || !warning) return edge;
  const better = playTyped(edge.fromFen, warning.betterSan);
  if (!better) return edge;
  const { engineWarning: _resolved, ...rest } = edge;
  return {
    ...rest,
    id: `${edge.repertoireId}:${edge.fromEpd}:${better.uci}`,
    san: better.san,
    uci: better.uci,
    toEpd: epdOf(better.fen),
    origin: 'engine',
    replacedFrom: { san: edge.san, winProbLoss: warning.winProbLoss },
  };
}

function createBuilder(t: Tables, query: QueryFn): RepertoireBuilder {
  const edgesOf = (repId: string) => [...t.edges.values()].filter((e) => e.repertoireId === repId);

  /** Drops edges no longer reachable from the start and keeps one card per user move. */
  const sync = (repId: string) => {
    const edges = edgesOf(repId);
    const from = new Map<string, RepertoireEdge[]>();
    for (const e of edges) from.set(e.fromEpd, [...(from.get(e.fromEpd) ?? []), e]);
    const reached = new Set<string>();
    const paths = new Map<string, string[]>();
    const queue: { epd: string; path: string[] }[] = [{ epd: START_EPD, path: [] }];
    const visited = new Set<string>();
    while (queue.length) {
      const { epd, path } = queue.shift()!;
      if (visited.has(epd)) continue;
      visited.add(epd);
      for (const e of from.get(epd) ?? []) {
        reached.add(e.id);
        if (e.side === 'user') paths.set(e.fromEpd, path);
        queue.push({ epd: e.toEpd, path: [...path, e.san] });
      }
    }
    for (const e of edges) if (!reached.has(e.id)) t.edges.delete(e.id);
    const wanted = new Map<string, RepertoireEdge>();
    for (const e of edges) if (reached.has(e.id) && e.side === 'user') wanted.set(`${repId}:${e.fromEpd}`, e);
    for (const c of [...t.cards.values()]) {
      if (c.repertoireId === repId && !wanted.has(c.id)) t.cards.delete(c.id);
    }
    const now = Date.now();
    for (const [id, e] of wanted) {
      const existing = t.cards.get(id);
      const lineSan = paths.get(e.fromEpd) ?? [];
      if (existing && existing.expectedUci === e.uci) {
        t.cards.set(id, { ...existing, lineSan });
        continue;
      }
      t.cards.set(id, {
        id,
        repertoireId: repId,
        fromEpd: e.fromEpd,
        fromFen: e.fromFen,
        lineSan,
        expectedSan: e.san,
        expectedUci: e.uci,
        fsrs: newFsrs(now),
      });
    }
    const rep = t.reps.get(repId);
    if (rep) t.reps.set(repId, { ...rep, updatedAt: now });
  };

  const addEdge = (
    rep: Repertoire,
    fromFen: string,
    san: string,
    origin: RepertoireEdge['origin'],
    extra: Partial<RepertoireEdge> = {},
  ): RepertoireEdge => {
    const played = playTyped(fromFen, san);
    if (!played) throw new Error(`${san} is not a legal move in this position.`);
    const fromEpd = epdOf(fromFen);
    const edge: RepertoireEdge = {
      id: `${rep.id}:${fromEpd}:${played.uci}`,
      repertoireId: rep.id,
      fromEpd,
      fromFen,
      toEpd: epdOf(played.fen),
      san: played.san,
      uci: played.uci,
      ply: plyOfFen(fromFen) + 1,
      side: sideToMove(fromFen) === rep.color ? 'user' : 'opponent',
      origin,
      ...extra,
    };
    t.edges.set(edge.id, edge);
    return edge;
  };

  const newRep = (name: string, color: Color, startSan: string[], source: Repertoire['source']): Repertoire => {
    const now = Date.now();
    repCounter += 1;
    const rep: Repertoire = { id: `rep${repCounter}`, name, color, startSan, source, createdAt: now, updatedAt: now };
    t.reps.set(rep.id, rep);
    return rep;
  };

  const need = (id: string): Repertoire => {
    const rep = t.reps.get(id);
    if (!rep) throw new Error('This repertoire no longer exists.');
    return rep;
  };

  return {
    async createFromDetected(line, name) {
      const rep = newRep(name ?? line.name ?? line.family, line.color, [], 'detected');
      for (const e of line.edges) {
        const edge = replaceFlagged({ ...e, id: `${rep.id}:${e.fromEpd}:${e.uci}`, repertoireId: rep.id });
        t.edges.set(edge.id, edge);
      }
      // The moves that followed a replaced move are no longer reachable; sync drops them.
      sync(rep.id);
      return t.reps.get(rep.id)!;
    },
    async createFromOpening(input) {
      const rep = newRep(input.name, input.color, [...input.startSan], input.source);
      const chess = new Chess();
      for (const san of input.startSan) {
        addEdge(rep, chess.fen(), san, 'catalog');
        chess.move(san);
      }
      sync(rep.id);
      return t.reps.get(rep.id)!;
    },
    async extend(repertoireId, opts: BuildOptions) {
      const rep = need(repertoireId);
      const maxPlies = (opts.maxMoves ?? REPERTOIRE_MAX_MOVES) * 2;
      const coverage = opts.coverage ?? REPERTOIRE_COVERAGE;
      const queue: { fen: string; path: string[] }[] = [{ fen: START_FEN, path: [] }];
      const visited = new Set<string>();
      let done = 0;
      let added = 0;
      let explorerCalls = 0;
      try {
        while (queue.length) {
          if (opts.signal?.aborted) throw abortError();
          const { fen, path } = queue.shift()!;
          const epd = epdOf(fen);
          if (visited.has(epd)) continue;
          visited.add(epd);
          const ply = path.length;
          const userTurn = sideToMove(fen) === rep.color;
          const here = () => edgesOf(rep.id).filter((e) => e.fromEpd === epd && (!userTurn || e.side === 'user'));
          const last = path.length ? formatLine(path.slice(-1), path.length) : 'the starting position';
          const step = userTurn ? `Choosing your move after ${last}` : `Asking the explorer about ${last}`;
          if (ply < maxPlies && ply >= rep.startSan.length && here().length === 0) {
            opts.onProgress?.({ done, total: done + queue.length + 1, step });
            const answer = await query({ fen, rating: opts.rating, timeClass: opts.timeClass }, opts.signal);
            explorerCalls += 1;
            if (userTurn) {
              const best = answer.moves[0];
              if (best) {
                addEdge(rep, fen, best.san, 'explorer');
                added += 1;
              }
            } else {
              let covered = 0;
              for (const m of answer.moves) {
                if (covered >= coverage) break;
                const share = answer.totalGames ? m.games / answer.totalGames : 0;
                addEdge(rep, fen, m.san, 'explorer', { share });
                covered += share;
                added += 1;
              }
            }
          }
          done += 1;
          opts.onProgress?.({ done, total: done + queue.length, step });
          if (ply >= maxPlies) continue;
          for (const e of here()) {
            const after = playTyped(fen, e.san);
            if (after) queue.push({ fen: after.fen, path: [...path, e.san] });
          }
        }
      } finally {
        // Moves found before a cancel are kept, with their cards.
        sync(rep.id);
      }
      return { added, explorerCalls };
    },
    async setUserMove(repertoireId, fromFen, san) {
      const rep = need(repertoireId);
      const epd = epdOf(fromFen);
      const played = playTyped(fromFen, san);
      if (!played) throw new Error(`${san} is not a legal move in this position.`);
      for (const e of edgesOf(rep.id)) {
        if (e.fromEpd === epd && e.side === 'user' && e.uci !== played.uci) t.edges.delete(e.id);
      }
      if (!edgesOf(rep.id).some((e) => e.fromEpd === epd && e.uci === played.uci)) addEdge(rep, fromFen, san, 'manual');
      sync(rep.id);
    },
    async addOpponentMove(repertoireId, fromFen, san) {
      const rep = need(repertoireId);
      const epd = epdOf(fromFen);
      const played = playTyped(fromFen, san);
      if (!played) throw new Error(`${san} is not a legal move in this position.`);
      if (!edgesOf(rep.id).some((e) => e.fromEpd === epd && e.uci === played.uci)) addEdge(rep, fromFen, san, 'manual');
      for (const u of [...t.uncovered.values()]) {
        if (u.repertoireId === rep.id && u.fromEpd === epd && sameSan(u.san, played.san)) t.uncovered.delete(u.id);
      }
      sync(rep.id);
    },
    async removeMove(edgeId) {
      const edge = t.edges.get(edgeId);
      if (!edge) return;
      t.edges.delete(edgeId);
      sync(edge.repertoireId);
    },
    async setNote(edgeId, note) {
      const edge = t.edges.get(edgeId);
      if (!edge) throw new Error('This move no longer exists.');
      const next = { ...edge };
      if (note?.trim()) next.note = note.trim();
      else delete next.note;
      t.edges.set(edgeId, next);
    },
  };
}

// ---------- training ----------

function startOfDay(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const MINUTE = 60_000;

/** Fixed-interval stand-in for FSRS: enough to see cards come back in the demo. */
function schedule(prev: FsrsState, grade: ReviewGrade, now: number): FsrsState {
  const base = { ...prev, reps: prev.reps + 1, lastReview: now, elapsedDays: prev.lastReview ? (now - prev.lastReview) / DAY_MS : 0 };
  if (grade === 'again') {
    return {
      ...base,
      state: prev.state === 2 ? 3 : 1,
      lapses: prev.state === 2 ? prev.lapses + 1 : prev.lapses,
      scheduledDays: 0,
      learningSteps: 0,
      stability: Math.max(0.2, prev.stability * 0.5),
      difficulty: Math.min(10, prev.difficulty + 1.5 || 6),
      due: now + MINUTE,
    };
  }
  if (prev.state !== 2) {
    if (grade === 'hard') return { ...base, state: 1, learningSteps: 1, scheduledDays: 0, stability: 0.5, difficulty: prev.difficulty || 6, due: now + 10 * MINUTE };
    const days = grade === 'easy' ? 3 : 1;
    return { ...base, state: 2, learningSteps: 0, scheduledDays: days, stability: days, difficulty: prev.difficulty || 5, due: now + days * DAY_MS };
  }
  const factor = grade === 'hard' ? 1.2 : grade === 'good' ? 2.5 : 3.5;
  const days = Math.max(1, Math.round(prev.scheduledDays * factor));
  return { ...base, state: 2, scheduledDays: days, stability: days, due: now + days * DAY_MS };
}

function createTraining(t: Tables, learn?: TrainerMockOptions['learn']): TrainingService {
  /** Card id → when it was first reviewed, for the daily new-card cap. */
  const introduced = new Map<string, number>();

  const due = (repertoireId: string | undefined, now: number) => {
    const all = [...t.cards.values()].filter((c) => repertoireId === undefined || c.repertoireId === repertoireId);
    const dayStart = startOfDay(now);
    const introducedToday = [...introduced.values()].filter((at) => at >= dayStart).length;
    const newLeft = Math.max(0, NEW_CARDS_PER_DAY - introducedToday);
    const missed = all.filter((c) => c.missedInGameAt !== undefined && c.fsrs.due <= now).sort((a, b) => b.missedInGameAt! - a.missedInGameAt!);
    const reviews = all.filter((c) => c.missedInGameAt === undefined && c.fsrs.state !== 0 && c.fsrs.due <= now).sort((a, b) => a.fsrs.due - b.fsrs.due);
    const fresh = all
      .filter((c) => c.missedInGameAt === undefined && c.fsrs.state === 0 && c.fsrs.due <= now)
      .sort((a, b) => a.lineSan.length - b.lineSan.length || a.id.localeCompare(b.id));
    return { all, list: [...missed, ...reviews, ...fresh.slice(0, newLeft)], fresh: fresh.slice(0, newLeft), blockedNew: fresh.length > newLeft };
  };

  return {
    async dueCards(opts = {}) {
      const { list } = due(opts.repertoireId, opts.now ?? Date.now());
      return opts.limit !== undefined ? list.slice(0, opts.limit) : list;
    },
    async review(cardId, playedSan, opts = {}) {
      const now = opts.now ?? Date.now();
      const card = t.cards.get(cardId);
      if (!card) throw new Error('This card no longer exists.');
      const correct = sameSan(playedSan, card.expectedSan);
      let verdict: MoveVerdict | undefined;
      if (!correct && learn) verdict = await learn.judge.judge(card.fromFen, playedSan);
      const playable = verdict !== undefined && verdict.winProbLoss < LABEL_THRESHOLDS.inaccuracy;
      const grade: ReviewGrade = playable ? 'hard' : !correct ? 'again' : opts.usedHint ? 'hard' : 'good';
      const edge = [...t.edges.values()].find((e) => e.repertoireId === card.repertoireId && e.fromEpd === card.fromEpd && e.side === 'user');
      const why = (await learn?.guides.explain(card.fromEpd, card.expectedSan))?.why ?? edge?.note;
      if (card.fsrs.state === 0 && !introduced.has(cardId)) introduced.set(cardId, now);
      const fsrs = schedule(card.fsrs, grade, now);
      const next: TrainingCard = { ...card, fsrs };
      if (correct) delete next.missedInGameAt;
      t.cards.set(cardId, next);
      t.logs.push({ id: t.logs.length + 1, cardId, at: now, grade, playedSan, correct, source: 'drill' });
      return {
        correct,
        expectedSan: card.expectedSan,
        grade,
        nextDue: fsrs.due,
        ...(playable ? { playable } : {}),
        ...(verdict ? { verdict } : {}),
        ...(why ? { why } : {}),
      };
    },
    async summary(opts = {}): Promise<TrainingSummary> {
      const now = opts.now ?? Date.now();
      const { all, list, fresh, blockedNew } = due(opts.repertoireId, now);
      const out: TrainingSummary = {
        dueNow: list.length,
        newToday: fresh.length,
        learning: all.filter((c) => c.fsrs.state === 1 || c.fsrs.state === 3).length,
        review: all.filter((c) => c.fsrs.state === 2).length,
        total: all.length,
      };
      if (list.length === 0) {
        const future = all.filter((c) => c.fsrs.due > now && c.fsrs.state !== 0).map((c) => c.fsrs.due);
        if (blockedNew) future.push(startOfDay(now) + DAY_MS);
        if (future.length) out.nextDue = Math.min(...future);
      }
      return out;
    },
    async applyGameFeedback(game: Game): Promise<GameFeedback> {
      const feedback: GameFeedback = { gameId: game.id, deviations: [], uncovered: [] };
      for (const rep of [...t.reps.values()].filter((r) => r.color === game.playerColor)) {
        const edges = [...t.edges.values()].filter((e) => e.repertoireId === rep.id);
        const chess = new Chess();
        for (let i = 0; i < game.sanMoves.length; i++) {
          const fen = chess.fen();
          const epd = epdOf(fen);
          const here = edges.filter((e) => e.fromEpd === epd);
          if (here.length === 0) break;
          const san = game.sanMoves[i]!;
          const userTurn = sideToMove(fen) === rep.color;
          if (!here.some((e) => sameSan(e.san, san))) {
            if (userTurn) {
              const cardId = `${rep.id}:${epd}`;
              const card = t.cards.get(cardId);
              if (card) {
                t.cards.set(cardId, { ...card, missedInGameAt: game.playedAt, fsrs: { ...card.fsrs, due: Math.min(card.fsrs.due, Date.now()) } });
                feedback.deviations.push({ cardId, ply: i + 1, playedSan: san, expectedSan: card.expectedSan });
              }
            } else {
              const id = `${rep.id}:${epd}:${san}`;
              const prev = t.uncovered.get(id);
              const reply: UncoveredReply = { id, repertoireId: rep.id, fromEpd: epd, fromFen: fen, san, ply: i + 1, gameId: game.id, seenAt: game.playedAt, count: (prev?.count ?? 0) + 1 };
              t.uncovered.set(id, reply);
              feedback.uncovered.push(reply);
            }
            break;
          }
          try {
            chess.move(san);
          } catch {
            break;
          }
        }
      }
      return feedback;
    },
  };
}

// ---------- assembly ----------

/** Waits for the seed before every async call, so screens never see a half-built demo. */
function gated<T extends object>(service: T, ready: Promise<void>): T {
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        await ready;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function seedDemo(t: Tables, discovery: RepertoireDiscovery, now: number): Promise<void> {
  // The fake explorer answers synchronously; yielding now and then keeps the page
  // (and tests that run while the demo seeds) responsive.
  let calls = 0;
  const builder = createBuilder(t, async (q) => {
    calls += 1;
    if (calls % 8 === 0) await nextMacrotask();
    return fakeExplorerAnswer(q, now);
  });
  const store = createStore(t);

  const caro = findOpening('Caro-Kann Defense: Advance Variation');
  const black = await builder.createFromOpening({ name: caro.name, color: 'black', startSan: caro.sanMoves, source: 'catalog' });
  await builder.extend(black.id, { rating: 1500, timeClass: 'blitz' });
  const blackCards = (await store.listCards({ repertoireId: black.id })).sort((a, b) => a.lineSan.length - b.lineSan.length);
  blackCards.forEach((card, i) => {
    if (i >= Math.ceil(blackCards.length * 0.6)) return;
    const days = 1 + (i % 6);
    const dueNow = i % 5 === 2;
    t.cards.set(card.id, {
      ...card,
      fsrs: { ...card.fsrs, state: 2, reps: 3, stability: days, difficulty: 5, scheduledDays: days, lastReview: now - 2 * DAY_MS, due: dueNow ? now - 3_600_000 : now + days * DAY_MS - 3_600_000 },
    });
  });
  const c6 = [...t.edges.values()].find((e) => e.repertoireId === black.id && e.side === 'user' && e.ply === 2);
  if (c6) t.edges.set(c6.id, { ...c6, note: 'Prepares ...d5 with a pawn ready to back it up.' });

  // A Black line from the user's games with flagged moves: they are replaced by
  // the engine's move, and there is no written guide for it.
  const flagged = (await discovery.detectFromGames('black')).find((l) => l.edges.some((e) => e.engineWarning));
  if (flagged) {
    const fixed = await builder.createFromDetected(flagged);
    await builder.extend(fixed.id, { rating: 1500, timeClass: 'blitz', maxMoves: 6 });
  }

  const [mainWhite] = await discovery.detectFromGames('white');
  if (!mainWhite) return;
  const white = await builder.createFromDetected(mainWhite);
  const whiteCards = (await store.listCards({ repertoireId: white.id })).sort((a, b) => a.lineSan.length - b.lineSan.length);
  whiteCards.slice(0, 3).forEach((card, i) => {
    t.cards.set(card.id, {
      ...card,
      fsrs: { ...card.fsrs, state: 2, reps: 2, stability: 2, difficulty: 5, scheduledDays: 2, lastReview: now - 3 * DAY_MS, due: now - (i + 1) * 3_600_000 },
      ...(i === 1 ? { missedInGameAt: now - 2 * DAY_MS } : {}),
    });
  });
  // One opponent reply seen in a game that the line does not cover yet.
  const userEdge = [...t.edges.values()].find((e) => e.repertoireId === white.id && e.side === 'user');
  if (userEdge) {
    const fen = playTyped(userEdge.fromFen, userEdge.san)?.fen;
    const covered = new Set([...t.edges.values()].filter((e) => e.repertoireId === white.id && e.fromEpd === userEdge.toEpd).map((e) => e.san));
    const reply = fen ? fakeExplorerAnswer({ fen, rating: 1500 }, now).moves.find((m) => !covered.has(m.san)) : undefined;
    if (fen && reply) {
      const id = `${white.id}:${userEdge.toEpd}:${reply.san}`;
      t.uncovered.set(id, { id, repertoireId: white.id, fromEpd: userEdge.toEpd, fromFen: fen, san: reply.san, ply: userEdge.ply + 1, gameId: 'lichess:dm01314f', seenAt: now - 3 * DAY_MS, count: 2 });
    }
  }
}

export function createTrainerMocks(options: TrainerMockOptions): TrainerMocks {
  const t: Tables = { reps: new Map(), edges: new Map(), cards: new Map(), logs: [], uncovered: new Map() };
  const explorer = createExplorer(options.explorerDelayMs ?? 0, options.token ?? null);
  const discovery = createDiscovery(options.repo, options.now);
  const ready = options.seed === false ? Promise.resolve() : seedDemo(t, discovery, options.now);
  return {
    catalog: createMockCatalog(),
    explorer,
    repertoires: gated(createStore(t), ready),
    discovery: gated(discovery, ready),
    builder: gated(createBuilder(t, (q, signal) => explorer.query(q, signal)), ready),
    training: gated(createTraining(t, options.learn), ready),
    ready,
    knownLoss(fromEpd, san) {
      for (const e of t.edges.values()) {
        if (e.fromEpd === fromEpd && e.replacedFrom && sameSan(e.replacedFrom.san, san)) {
          return { winProbLoss: e.replacedFrom.winProbLoss, bestSan: e.san };
        }
      }
      return undefined;
    },
  };
}
