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
