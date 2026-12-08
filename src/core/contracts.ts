// Module boundaries. Each agent implements one side and codes against the
// others through these interfaces only. Owned by the lead.

import type {
  Color,
  LogEntry,
  LogLevel,
  LogScope,
  Game,
  GameAnalysis,
  GamePhase,
  GameSummary,
  PositionEval,
  QueueEntry,
  Site,
  SyncState,
  TimeClass,
} from './types';

// ---------- Import (Agent A) ----------

export interface FetchOptions {
  /** Only games that ended after this epoch ms. */
  since?: number;
  signal?: AbortSignal;
  /** Called as each game is parsed, for progress UI. */
  onGame?: (game: Game) => void;
}

export interface GameSource {
  readonly site: Site;
  fetchGames(username: string, opts?: FetchOptions): Promise<Game[]>;
}

export interface OpeningMatch {
  eco: string;
  name: string;
  ply: number;
}

export interface OpeningLookup {
  /** Deepest named opening reached by the move sequence. */
  match(sanMoves: string[]): OpeningMatch | undefined;
}

// ---------- Storage (Agent A) ----------

export interface GameFilter {
  site?: Site;
  timeClass?: TimeClass;
  /** Epoch ms lower bound on playedAt. */
  since?: number;
  limit?: number;
}

export interface GameRepository {
  /** Inserts or replaces by id. Returns the number of games that were new. */
  upsertGames(games: Game[]): Promise<number>;
  getGame(id: string): Promise<Game | undefined>;
  /** Newest first. */
  listGames(filter?: GameFilter): Promise<Game[]>;
  countGames(filter?: GameFilter): Promise<number>;
  /** Games from the last WINDOW_DAYS, at most WINDOW_CAP, newest first. */
  getAnalyzedWindow(now?: number): Promise<Game[]>;

  saveAnalysis(analysis: GameAnalysis): Promise<void>;
  getAnalysis(gameId: string): Promise<GameAnalysis | undefined>;
  listSummaries(gameIds?: string[]): Promise<GameSummary[]>;
  /** Drops per-move evals for games outside the window; keeps summaries. */
  pruneOutsideWindow(now?: number): Promise<number>;

  getSyncState(site: Site, username: string): Promise<SyncState | undefined>;
  setSyncState(state: SyncState): Promise<void>;
}

/** Persistence for the analysis queue (implemented by Agent A in Dexie). */
export interface QueueStore {
  put(entries: QueueEntry[]): Promise<void>;
  get(gameId: string): Promise<QueueEntry | undefined>;
  /** Oldest enqueuedAt first. */
  listByStatus(status: QueueEntry['status']): Promise<QueueEntry[]>;
  remove(gameId: string): Promise<void>;
}

// ---------- Engine (Agent B) ----------

export interface EvaluateOptions {
  depth: number;
  signal?: AbortSignal;
}

export interface Engine {
  /** Build id, e.g. "stockfish-19-lite-single". */
  readonly id: string;
  init(): Promise<void>;
  evaluate(fen: string, opts: EvaluateOptions): Promise<PositionEval>;
  terminate(): void;
}

export interface AnalyzeOptions {
  signal?: AbortSignal;
  /** Called after each ply is evaluated (shallow or deep pass). */
  onPly?: (done: number, total: number) => void;
}

export interface Analyzer {
  analyzeGame(game: Game, opts?: AnalyzeOptions): Promise<GameAnalysis>;
}

export type PhaseClassifier = (fen: string, ply: number, openingPly?: number) => GamePhase;

export interface QueueProgress {
  pending: number;
  done: number;
  errors: number;
  running: boolean;
  /** Game being analyzed right now, if any. */
  currentGameId?: string;
  currentPly?: number;
  currentTotalPlies?: number;
}

export interface AnalysisQueue {
  enqueue(gameIds: string[]): Promise<void>;
  start(): void;
  pause(): void;
  progress(): QueueProgress;
  /** Returns an unsubscribe function. */
  subscribe(listener: (p: QueueProgress) => void): () => void;
  /** Fires after each game's analysis is saved. */
  onGameAnalyzed(listener: (analysis: GameAnalysis) => void): () => void;
  /** Entries whose analysis failed, with the error message. */
  failures(): Promise<QueueEntry[]>;
  /**
   * Removes pending entries whose game is not in `gameIds` (games that left the
   * analyzed window). The game being analyzed right now is left alone.
   * Returns how many entries were removed.
   */
  retainOnly(gameIds: string[]): Promise<number>;
}

// ---------- App wiring (lead integrates; Agent C consumes) ----------

export interface Usernames {
  lichess?: string;
  chesscom?: string;
}

export interface SyncProgress {
  site: Site;
  imported: number;
  done: boolean;
  error?: string;
}

export interface SyncResult {
  newGames: number;
  errors: { site: Site; message: string }[];
}

// ---------- Logging (lead implements; Agent C reads) ----------

export interface LogQuery {
  levels?: LogLevel[];
  scopes?: LogScope[];
  /** Case-insensitive match on event, message and serialized data. */
  text?: string;
  /** Only this page load's entries. */
  session?: string;
  since?: number;
  /** Default 500. */
  limit?: number;
}

export interface LogReader {
  /** Id of the current page load. */
  readonly sessionId: string;
  /** Newest first, from persistent storage (survives reloads). */
  query(q?: LogQuery): Promise<LogEntry[]>;
  /** Live entries as they are written. Returns an unsubscribe function. */
  subscribe(listener: (entry: LogEntry) => void): () => void;
  clear(): Promise<void>;
  /** Pretty JSON with an environment header, ready to download or paste into a bug report. */
  exportJson(q?: LogQuery): Promise<string>;
}

// ---------- Dashboard statistics (Agent A implements; Agent C reads) ----------

export interface StatsFilter {
  /**
   * 'last90': games from the last WINDOW_DAYS that pass the eligibility rules in
   * core/rules.ts (no WINDOW_CAP: the cap only limits engine work).
   * 'all': every imported game.
   */
  range: 'last90' | 'all';
  site?: Site;
  timeClass?: TimeClass;
}

export interface ResultCounts {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** (wins + 0.5 × draws) / games, 0..1; 0 when games is 0. */
  score: number;
}

export interface OpeningVariationStat {
  /** Full opening name as matched, e.g. "Sicilian Defense: Najdorf Variation". */
  name: string;
  eco?: string;
  results: ResultCounts;
  /** games < MIN_PATTERN_OCCURRENCES */
  lowConfidence: boolean;
}

export interface OpeningFamilyStat {
  /** Text before the first ":" of the opening name, e.g. "Sicilian Defense"; "Unknown" when unnamed. */
  family: string;
  /** The user's color in these games. Families are listed per color. */
  color: Color;
  results: ResultCounts;
  lowConfidence: boolean;
  /** Most played first. */
  variations: OpeningVariationStat[];
}

export interface PhaseStat {
  phase: GamePhase;
  /** Move-weighted accuracy over analyzed games; undefined when no moves. */
  accuracy?: number;
  /** User moves behind the accuracy. */
  moves: number;
  /** Share (0..1) of analyzed games whose first mistake or blunder fell in this phase. */
  firstMistakeShare: number;
}

export interface DashboardStats {
  filter: StatsFilter;
  /** Epoch ms bounds of the games counted; `from` absent for 'all'. */
  from?: number;
  to: number;
  /** Games counted in results and openings. */
  games: number;
  /** Games among them with a summary (phase stats are based on these). */
  analyzedGames: number;
  /** analyzedGames < LOW_CONFIDENCE_GAMES */
  lowConfidence: boolean;
  byColor: Record<Color, ResultCounts>;
  /** Both colors; most played first. */
  openings: OpeningFamilyStat[];
  phases: PhaseStat[];
  /** Average ply where known theory ended, over analyzed games with theoryPly; undefined if none. */
  averageTheoryPly?: number;
}

export interface StatsService {
  getDashboard(filter: StatsFilter, now?: number): Promise<DashboardStats>;
}

export interface AppServices {
  repo: GameRepository;
  queue: AnalysisQueue;
  logs: LogReader;
  stats: StatsService;
  /** Imports new games from every site with a username, then enqueues the analyzed window. */
  sync(usernames: Usernames, onProgress?: (p: SyncProgress) => void): Promise<SyncResult>;
}
