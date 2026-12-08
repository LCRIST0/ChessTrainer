// Shared domain types. Owned by the lead; agents must not change these
// without asking. Add new fields as optional to stay backward compatible.

export type Site = 'lichess' | 'chesscom';
export type Color = 'white' | 'black';
export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence';
/** Result from the app user's point of view. */
export type Result = 'win' | 'loss' | 'draw';

export interface Game {
  /** Stable id: `${site}:${siteGameId}` */
  id: string;
  site: Site;
  siteGameId: string;
  url: string;
  /** Username on that site of the app user. */
  username: string;
  /** Epoch ms when the game ended. */
  playedAt: number;
  timeClass: TimeClass;
  /** Raw time control, e.g. "180+2". */
  timeControl: string;
  rated: boolean;
  playerColor: Color;
  result: Result;
  playerRating?: number;
  opponentName: string;
  opponentRating?: number;
  /** Full PGN as delivered by the site. */
  pgn: string;
  /** Moves in SAN, in order. */
  sanMoves: string[];
  /** Remaining clock in ms after each ply, when the site provides it. */
  clocksMs?: number[];
  /** Filled by the opening lookup (Lichess chess-openings, matched by EPD). */
  eco?: string;
  openingName?: string;
  /** Ply count of the deepest position that matched a named opening. */
  openingPly?: number;
}

export type MoveLabel = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
export type GamePhase = 'opening' | 'middlegame' | 'endgame';

/** Engine evaluation of one position, always from White's point of view. */
export interface PositionEval {
  fen: string;
  /** Centipawns, White's view. Absent when `mate` is set. */
  cp?: number;
  /** Moves to mate, White's view (positive = White mates). */
  mate?: number;
  depth: number;
  bestMoveUci?: string;
}

export interface MoveEval {
  /** 1-based ply index of the move played. */
  ply: number;
  san: string;
  uci: string;
  color: Color;
  phase: GamePhase;
  before: PositionEval;
  after: PositionEval;
  /** Win probability (0..1) for the side that moved, before and after the move. */
  winProbBefore: number;
  winProbAfter: number;
  /** max(0, winProbBefore - winProbAfter) */
  winProbLoss: number;
  label: MoveLabel;
}

export interface GameSummary {
  gameId: string;
  /** App user's accuracy, 0..100. */
  accuracy: number;
  /** Ply of the app user's first mistake or blunder. */
  firstMistakePly?: number;
  firstMistakePhase?: GamePhase;
  /** Phase containing the app user's largest win-probability loss. */
  decisivePhase?: GamePhase;
  /** Label counts for the app user's moves only. */
  counts: Record<MoveLabel, number>;
  /**
   * App user's accuracy (0..100) per phase. The opening value counts only moves
   * after the user left known theory; a phase with no such moves is absent.
   * Optional because analyses saved before this field existed lack it.
   */
  phaseAccuracy?: Partial<Record<GamePhase, number>>;
  /** Number of the app user's moves behind each phaseAccuracy value (for weighted averages). */
  phaseMoves?: Partial<Record<GamePhase, number>>;
  /** Ply of the last known-theory move (game.openingPly at analysis time), 0 if none. */
  theoryPly?: number;
}

export interface GameAnalysis {
  gameId: string;
  /** Engine build id, e.g. "stockfish-19-lite-single". */
  engine: string;
  analyzedAt: number;
  /** Dropped when the game leaves the analyzed window; the summary stays. */
  moves?: MoveEval[];
  summary: GameSummary;
}

export type QueueStatus = 'pending' | 'shallow-done' | 'done' | 'error';

export interface QueueEntry {
  gameId: string;
  status: QueueStatus;
  enqueuedAt: number;
  updatedAt: number;
  error?: string;
}

export interface SyncState {
  site: Site;
  username: string;
  /** Epoch ms of the newest game already imported. */
  lastGameAt?: number;
  lastSyncAt?: number;
}

// ---------- Logging ----------

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** One scope per module area, so the log can be filtered by where things happened. */
export type LogScope =
  | 'app'
  | 'sync'
  | 'http'
  | 'import.lichess'
  | 'import.chesscom'
  | 'openings'
  | 'storage'
  | 'engine'
  | 'analyzer'
  | 'queue'
  | 'ui';

export interface LogErrorInfo {
  name: string;
  message: string;
  stack?: string;
  /** HTTP status when the error came from a response. */
  status?: number;
  cause?: LogErrorInfo;
}

export interface LogEntry {
  /** Persistent auto-increment id; absent until stored. */
  id?: number;
  /** Epoch ms. */
  at: number;
  /** One id per page load, to group a run's entries. */
  session: string;
  level: LogLevel;
  scope: LogScope;
  /** Stable machine-readable name, dot-separated: "http.response", "queue.game_done". */
  event: string;
  /** One readable sentence. */
  message: string;
  /** Small JSON-safe details: ids, counts, durations (ms), URLs, statuses. */
  data?: Record<string, unknown>;
  error?: LogErrorInfo;
}

// ---------- Opening trainer ----------

export type RepertoireSource = 'detected' | 'catalog' | 'custom';

export interface Repertoire {
  id: string;
  name: string;
  /** The color the user plays in this repertoire. */
  color: Color;
  /** SAN moves from the initial position to where the repertoire starts (e.g. a named opening). */
  startSan: string[];
  source: RepertoireSource;
  createdAt: number;
  updatedAt: number;
}

/** Where a repertoire move came from. */
export type MoveOrigin = 'games' | 'explorer' | 'engine' | 'catalog' | 'manual';

/** One move in a repertoire tree, keyed by the position it is played from. */
export interface RepertoireEdge {
  /** `${repertoireId}:${fromEpd}:${uci}` */
  id: string;
  repertoireId: string;
  /** EPD (first 4 FEN fields) of the position the move is played from. */
  fromEpd: string;
  /** Full FEN of that position, for the board. */
  fromFen: string;
  toEpd: string;
  san: string;
  uci: string;
  /** Ply of this move from the initial position (1 = White's first move). */
  ply: number;
  /** The user's moves are trained; opponent moves are the prompts. */
  side: 'user' | 'opponent';
  origin: MoveOrigin;
  /** Opponent moves: share (0..1) of explorer games (or the user's games) that continue with this move. */
  share?: number;
  /** The user's own note on the idea of the move. */
  note?: string;
  /** The user's usual move here loses this much win probability per the engine; betterSan is the engine's move. */
  engineWarning?: { winProbLoss: number; betterSan: string };
  /**
   * Set when a flagged move from the user's games was replaced by the engine's
   * better move: the user's original move and what it lost.
   */
  replacedFrom?: { san: string; winProbLoss: number };
  /** Times this move was played in Practice (opponent moves: used to rotate branches). */
  practiced?: number;
}

/** FSRS scheduling state per card. Mirrors ts-fsrs Card, with epoch ms instead of Date. */
export interface FsrsState {
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  /** 0 New, 1 Learning, 2 Review, 3 Relearning (ts-fsrs State). */
  state: 0 | 1 | 2 | 3;
  lastReview?: number;
}

/** One trainable position: the user is to move and must play the repertoire move. */
export interface TrainingCard {
  /** `${repertoireId}:${fromEpd}` */
  id: string;
  repertoireId: string;
  fromEpd: string;
  fromFen: string;
  /** SAN moves from the initial position to fromFen (one path if several transpose). */
  lineSan: string[];
  expectedSan: string;
  expectedUci: string;
  fsrs: FsrsState;
  /** Set by game feedback: the card was missed in a real game at this time. */
  missedInGameAt?: number;
}

export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';

export interface ReviewLog {
  id?: number;
  cardId: string;
  at: number;
  grade: ReviewGrade;
  playedSan: string;
  correct: boolean;
  source: 'drill' | 'game';
}

/** An opponent reply seen in a real game that the repertoire does not cover yet. */
export interface UncoveredReply {
  /** `${repertoireId}:${fromEpd}:${san}` */
  id: string;
  repertoireId: string;
  fromEpd: string;
  fromFen: string;
  san: string;
  ply: number;
  gameId: string;
  seenAt: number;
  /** How many games reached it. */
  count: number;
}

/** One move of a guide's main line, with the reason it is played. */
export interface GuideMove {
  san: string;
  /** One or two sentences: the idea of the move. */
  why: string;
}

/** Written guide for one opening family, from one side's point of view. */
export interface OpeningGuide {
  /** Slug, e.g. "caro-kann-black". */
  id: string;
  /** Matches OpeningEntry.family, e.g. "Caro-Kann Defense". */
  family: string;
  /** The side the guide teaches. */
  color: Color;
  /** Moves that define the opening, from the initial position (e.g. ["e4", "c6"]). */
  startSan: string[];
  /** Two or three sentences: what the opening is about. */
  summary: string;
  goals: string[];
  /** The typical pawn structure and what it means for both sides. */
  pawnStructure: string;
  plans: string[];
  /** Common club-level mistakes, with the reason they are mistakes. */
  pitfalls: string[];
  /** Main line from the initial position, both sides, with the idea of every move. */
  mainLine: GuideMove[];
}

