// Module boundaries. Each agent implements one side and codes against the
// others through these interfaces only. Owned by the lead.

import type { CurrentRatings } from './rules';
import type {
  Color,
  MoveLabel,
  OpeningGuide,
  Repertoire,
  RepertoireEdge,
  RepertoireSource,
  ReviewGrade,
  ReviewLog,
  TrainingCard,
  UncoveredReply,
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

  /** The user's latest rating per site + time control (see core/rules poolKey). */
  currentRatings(): Promise<CurrentRatings>;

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

// ---------- Opening trainer ----------

/** A named opening from the bundled Lichess chess-openings data (CC0). */
export interface OpeningEntry {
  eco: string;
  /** Full name, e.g. "Caro-Kann Defense: Advance Variation". */
  name: string;
  /** Text before the first ":" of the name. */
  family: string;
  sanMoves: string[];
  /** EPD of the final position. */
  epd: string;
}

export interface OpeningCatalog {
  /** Case-insensitive match on name, family and ECO; families first, shortest lines first. */
  search(text: string, limit?: number): Promise<OpeningEntry[]>;
  byEpd(epd: string): Promise<OpeningEntry | undefined>;
}

export interface ExplorerMove {
  san: string;
  uci: string;
  white: number;
  draws: number;
  black: number;
  /** white + draws + black */
  games: number;
  averageRating?: number;
}

export interface ExplorerQuery {
  fen: string;
  /** The user's rating; the client maps it to the explorer's rating buckets (this and the next one up). */
  rating: number;
  timeClass?: TimeClass;
}

export interface ExplorerResult {
  /** Most played first. */
  moves: ExplorerMove[];
  totalGames: number;
  fromCache: boolean;
  fetchedAt: number;
}

/**
 * Lichess opening explorer (lichess games database). Requires the user's personal
 * Lichess token since the explorer stopped accepting anonymous requests.
 */
export interface ExplorerClient {
  hasToken(): boolean;
  /** Stored in this browser only; null removes it. */
  setToken(token: string | null): void;
  /** Resolves true if the explorer accepts the token. */
  testToken(token: string): Promise<boolean>;
  /**
   * Answers are cached locally (IndexedDB). When the explorer is unreachable a
   * cached answer is returned even if stale. Errors have readable messages
   * (no token, token rejected, offline, explorer down).
   */
  query(q: ExplorerQuery, signal?: AbortSignal): Promise<ExplorerResult>;
}

export interface RepertoireStore {
  listRepertoires(): Promise<Repertoire[]>;
  getRepertoire(id: string): Promise<Repertoire | undefined>;
  saveRepertoire(r: Repertoire): Promise<void>;
  /** Also deletes its edges, cards, review logs and uncovered replies. */
  deleteRepertoire(id: string): Promise<void>;
  listEdges(repertoireId: string): Promise<RepertoireEdge[]>;
  putEdges(edges: RepertoireEdge[]): Promise<void>;
  deleteEdges(ids: string[]): Promise<void>;
  /** All cards, or one repertoire's; dueBefore filters on fsrs.due. */
  listCards(filter?: { repertoireId?: string; dueBefore?: number }): Promise<TrainingCard[]>;
  putCards(cards: TrainingCard[]): Promise<void>;
  deleteCards(ids: string[]): Promise<void>;
  addReviewLog(log: ReviewLog): Promise<void>;
  listReviewLogs(filter?: { cardId?: string; since?: number }): Promise<ReviewLog[]>;
  putUncovered(replies: UncoveredReply[]): Promise<void>;
  listUncovered(repertoireId?: string): Promise<UncoveredReply[]>;
  deleteUncovered(ids: string[]): Promise<void>;
}

/** A line the user actually plays, built from their imported games. */
export interface DetectedLine {
  color: Color;
  /** Family of the deepest named opening the line reaches ("Unknown" if none). */
  family: string;
  /** Deepest named opening reached by the main line, if any. */
  name?: string;
  eco?: string;
  /** Games that follow at least the first user move of this line. */
  games: number;
  results: ResultCounts;
  /**
   * Tree from the initial position, at most REPERTOIRE_MAX_MOVES deep. User moves:
   * the user's most frequent move at each position reached at least
   * MIN_PATTERN_OCCURRENCES times. Opponent moves: replies with share ≥
   * DETECT_MIN_REPLY_SHARE. engineWarning is set when analyses show the user's
   * usual move loses ≥ LABEL_THRESHOLDS.inaccuracy on average.
   */
  edges: Omit<RepertoireEdge, 'id' | 'repertoireId'>[];
}

export interface OpeningSuggestion {
  /** most_played: the user's own lines; needs_work: low score with enough games; starter: a sound low-theory choice for beginners. */
  kind: 'most_played' | 'needs_work' | 'starter';
  color: Color;
  family: string;
  name: string;
  eco?: string;
  startSan: string[];
  games?: number;
  /** 0..1 */
  score?: number;
  /** One sentence shown to the user. */
  reason: string;
}

export interface RepertoireDiscovery {
  /** From games in the last WINDOW_DAYS that pass the eligibility rules; most played first. */
  detectFromGames(color: Color): Promise<DetectedLine[]>;
  suggestions(): Promise<OpeningSuggestion[]>;
}

export interface BuildProgress {
  done: number;
  total: number;
  /** Current step for the UI, e.g. "Asking the explorer about 3. e5". */
  step: string;
}

export interface BuildOptions {
  /** Full moves deep; default REPERTOIRE_MAX_MOVES. */
  maxMoves?: number;
  /** Default REPERTOIRE_COVERAGE. */
  coverage?: number;
  /** Rating used for explorer queries (opponents at this level). */
  rating: number;
  timeClass?: TimeClass;
  signal?: AbortSignal;
  onProgress?: (p: BuildProgress) => void;
}

export interface RepertoireBuilder {
  createFromDetected(line: DetectedLine, name?: string): Promise<Repertoire>;
  createFromOpening(input: { name: string; color: Color; startSan: string[]; source: RepertoireSource }): Promise<Repertoire>;
  /**
   * Fills the tree up to maxMoves, keeping existing moves. Opponent positions:
   * explorer replies, most played first, until `coverage` of games. User
   * positions without a move: an explorer candidate checked by the local engine.
   * Creates or updates the training cards.
   */
  extend(repertoireId: string, opts: BuildOptions): Promise<{ added: number; explorerCalls: number }>;
  /** Sets the user's move at a position; the subtree below the old move is removed. */
  setUserMove(repertoireId: string, fromFen: string, san: string): Promise<void>;
  addOpponentMove(repertoireId: string, fromFen: string, san: string): Promise<void>;
  /** Removes the move and everything only reachable through it. */
  removeMove(edgeId: string): Promise<void>;
  setNote(edgeId: string, note: string | null): Promise<void>;
}

export interface TrainingSummary {
  dueNow: number;
  /** New cards available today (after the NEW_CARDS_PER_DAY cap). */
  newToday: number;
  learning: number;
  review: number;
  total: number;
  /** Next due time after now, if nothing is due. */
  nextDue?: number;
}

export interface ReviewOutcome {
  /** True only for the repertoire move. */
  correct: boolean;
  /**
   * Not the repertoire move, but the engine finds it fine (loss below
   * LABEL_THRESHOLDS.inaccuracy): graded 'hard', not counted as a mistake.
   */
  playable?: boolean;
  expectedSan: string;
  grade: ReviewGrade;
  nextDue: number;
  /** Engine verdict on the played move when it differed from the repertoire move. */
  verdict?: MoveVerdict;
  /** Why the repertoire move is played: guide text, else the user's note. */
  why?: string;
}

export interface GameFeedback {
  gameId: string;
  /** User moves that left the repertoire; their cards are now due. */
  deviations: { cardId: string; ply: number; playedSan: string; expectedSan: string }[];
  /** Opponent replies the repertoire does not cover (also stored as UncoveredReply). */
  uncovered: UncoveredReply[];
}

export interface TrainingService {
  /** Due cards (FSRS), missed-in-game first, then by due time; new cards capped per day. */
  dueCards(opts?: { repertoireId?: string; now?: number; limit?: number }): Promise<TrainingCard[]>;
  /**
   * Grades the user's move on a card: wrong → again; right with a hint → hard;
   * right → good. Updates FSRS state and writes a ReviewLog.
   */
  review(cardId: string, playedSan: string, opts?: { now?: number; usedHint?: boolean }): Promise<ReviewOutcome>;
  summary(opts?: { repertoireId?: string; now?: number }): Promise<TrainingSummary>;
  /** Compares a game with the user's repertoires of that color. */
  applyGameFeedback(game: Game): Promise<GameFeedback>;
}

// ---------- Learn and Practice ----------

/** Local-engine verdict on one move. */
export interface MoveVerdict {
  san: string;
  uci: string;
  /** Win probability lost by the side that moved versus the engine's best move, 0..1. */
  winProbLoss: number;
  label: MoveLabel;
  bestSan: string;
  bestUci: string;
  /** Evaluation after the played move (White's view). */
  after: PositionEval;
  /** Evaluation after the best move (White's view). */
  best: PositionEval;
}

export interface MoveJudge {
  /** Judges `san` from `fen` with the local engine (DEEP_DEPTH); results cached per fen + move. */
  judge(fen: string, san: string, opts?: { signal?: AbortSignal }): Promise<MoveVerdict>;
}

export interface GuideLibrary {
  list(): Promise<OpeningGuide[]>;
  get(id: string): Promise<OpeningGuide | undefined>;
  /** The guide of the same color whose family matches the repertoire's opening (name, or its start moves). */
  forRepertoire(rep: Repertoire): Promise<OpeningGuide | undefined>;
  /** A guide's reason for playing `san` from the position `fromEpd` (any guide's main line; transpositions count). */
  explain(fromEpd: string, san: string): Promise<{ why: string; guideId: string } | undefined>;
}

export interface PracticeCheck {
  /**
   * repertoire: the repertoire move. playable: another move the engine finds fine
   * (loss below LABEL_THRESHOLDS.inaccuracy). mistake: worse than that.
   */
  kind: 'repertoire' | 'playable' | 'mistake';
  /** The repertoire move at this position. */
  expected: RepertoireEdge;
  /** Engine verdict on the played move; absent when it was the repertoire move. */
  verdict?: MoveVerdict;
  /** Why the repertoire move is played: guide text, else the user's note. */
  why?: string;
}

export interface PracticeService {
  /**
   * The opponent's reply at a position, rotating through branches over runs:
   * least practiced first, ties by share. Undefined when the line ends here.
   * Increments the chosen edge's `practiced` count.
   */
  nextOpponentMove(repertoireId: string, fromFen: string): Promise<RepertoireEdge | undefined>;
  /**
   * Checks the user's move where the repertoire has a user move; undefined when the
   * position has none (end of the line). A 'mistake' makes that position's card due now.
   */
  checkUserMove(repertoireId: string, fromFen: string, san: string, opts?: { signal?: AbortSignal }): Promise<PracticeCheck | undefined>;
  /** Opponent moves practiced at least once, out of all opponent moves in the repertoire. */
  coverage(repertoireId: string): Promise<{ practiced: number; total: number }>;
}

export interface AppServices {
  repo: GameRepository;
  queue: AnalysisQueue;
  logs: LogReader;
  stats: StatsService;
  catalog: OpeningCatalog;
  explorer: ExplorerClient;
  repertoires: RepertoireStore;
  discovery: RepertoireDiscovery;
  builder: RepertoireBuilder;
  training: TrainingService;
  guides: GuideLibrary;
  judge: MoveJudge;
  practice: PracticeService;
  /** Imports new games from every site with a username, then enqueues the analyzed window. */
  sync(usernames: Usernames, onProgress?: (p: SyncProgress) => void): Promise<SyncResult>;
}
