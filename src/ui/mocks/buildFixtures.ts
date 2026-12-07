import { Chess } from 'chess.js';
import { DAY_MS, DEEP_DEPTH, LABEL_THRESHOLDS, SHALLOW_DEPTH } from '@/core/constants';
import type {
  Color,
  Game,
  GameAnalysis,
  GamePhase,
  GameSummary,
  MoveEval,
  MoveLabel,
  PositionEval,
} from '@/core/types';
import type { GameFixture } from './fixtures';
import { MOCK_USERNAME } from './fixtures';

/** Small deterministic PRNG so fixtures look the same on every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function parseTimeControl(tc: string): { baseMs: number; incMs: number } | undefined {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(tc);
  if (!match) return undefined;
  return { baseMs: Number(match[1]) * 1000, incMs: Number(match[2] ?? 0) * 1000 };
}

function buildClocks(plies: number, tc: string, rand: () => number): number[] | undefined {
  const parsed = parseTimeControl(tc);
  if (!parsed) return undefined;
  const remaining = [parsed.baseMs, parsed.baseMs];
  const clocks: number[] = [];
  for (let i = 0; i < plies; i++) {
    const side = i % 2;
    const current = remaining[side] ?? 0;
    // Spend a slice of the remaining time; later moves get relatively more.
    const spent = Math.round(current * (0.02 + rand() * 0.08));
    const next = Math.max(0, current - spent + parsed.incMs);
    remaining[side] = next;
    clocks.push(next);
  }
  return clocks;
}

function buildPgn(f: GameFixture, sanMoves: string[], playedAt: number): string {
  const white = f.playerColor === 'white' ? MOCK_USERNAME : f.opponentName;
  const black = f.playerColor === 'black' ? MOCK_USERNAME : f.opponentName;
  const playerScore = f.result === 'win' ? '1' : f.result === 'loss' ? '0' : '1/2';
  const whiteScore = f.playerColor === 'white' ? playerScore : f.result === 'win' ? '0' : f.result === 'loss' ? '1' : '1/2';
  const result =
    whiteScore === '1/2' ? '1/2-1/2' : whiteScore === '1' ? '1-0' : '0-1';
  const date = new Date(playedAt).toISOString().slice(0, 10).replaceAll('-', '.');
  const body = sanMoves
    .map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san))
    .join(' ');
  return [
    `[Event "Rated ${f.timeClass} game"]`,
    `[Site "${f.site === 'lichess' ? 'https://lichess.org' : 'Chess.com'}"]`,
    `[Date "${date}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "${result}"]`,
    `[ECO "${f.eco}"]`,
    `[TimeControl "${f.timeControl}"]`,
    '',
    `${body} ${result}`,
  ].join('\n');
}

export function buildGame(f: GameFixture, now: number): Game {
  const sanMoves = f.moves.split(' ');
  const playedAt = now - f.daysAgo * DAY_MS - (hash(f.siteGameId) % 36_000_000);
  const rand = mulberry32(hash(f.siteGameId));
  const url =
    f.site === 'lichess'
      ? `https://lichess.org/${f.siteGameId}`
      : `https://www.chess.com/game/live/${f.siteGameId}`;
  const game: Game = {
    id: `${f.site}:${f.siteGameId}`,
    site: f.site,
    siteGameId: f.siteGameId,
    url,
    username: MOCK_USERNAME,
    playedAt,
    timeClass: f.timeClass,
    timeControl: f.timeControl,
    rated: true,
    playerColor: f.playerColor,
    result: f.result,
    playerRating: f.playerRating,
    opponentName: f.opponentName,
    opponentRating: f.opponentRating,
    pgn: buildPgn(f, sanMoves, playedAt),
    sanMoves,
    eco: f.eco,
    openingName: f.openingName,
    openingPly: f.openingPly,
  };
  if (f.withClocks) {
    const clocks = buildClocks(sanMoves.length, f.timeControl, rand);
    if (clocks) game.clocksMs = clocks;
  }
  return game;
}

// Lichess-style win-chance curve; mirrors what the real analyzer is expected to use.
function whiteWinProb(ev: PositionEval): number {
  if (ev.mate !== undefined) {
    if (ev.mate === 0) return ev.fen.split(' ')[1] === 'w' ? 0 : 1;
    return ev.mate > 0 ? 1 : 0;
  }
  return 1 / (1 + Math.exp(-0.00368208 * (ev.cp ?? 0)));
}

function labelFor(loss: number): MoveLabel {
  if (loss >= LABEL_THRESHOLDS.blunder) return 'blunder';
  if (loss >= LABEL_THRESHOLDS.mistake) return 'mistake';
  if (loss >= LABEL_THRESHOLDS.inaccuracy) return 'inaccuracy';
  return loss < 0.01 ? 'best' : 'good';
}

function phaseFor(fen: string, ply: number, openingPly: number): GamePhase {
  if (ply <= Math.max(openingPly, 16)) return 'opening';
  const board = fen.split(' ')[0] ?? '';
  const pieces = board.replace(/[^nbrqNBRQ]/g, '').length;
  return pieces <= 6 ? 'endgame' : 'middlegame';
}

function moveAccuracy(winProbLoss: number): number {
  const raw = 103.1668 * Math.exp(-0.04354 * winProbLoss * 100) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function buildAnalysis(game: Game, f: GameFixture, now: number, keepMoves: boolean): GameAnalysis {
  const rand = mulberry32(hash(`${game.id}:evals`));
  const anchors = new Map(f.anchors.map((a) => [a.ply, a]));
  const chess = new Chess();
  let before: PositionEval = { fen: chess.fen(), cp: 25, depth: DEEP_DEPTH };
  const moves: MoveEval[] = [];

  game.sanMoves.forEach((san, index) => {
    const ply = index + 1;
    const color: Color = ply % 2 === 1 ? 'white' : 'black';
    const legal = chess.moves({ verbose: true });
    const move = chess.move(san);
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const fen = chess.fen();
    const anchor = anchors.get(ply);
    let after: PositionEval;
    if (anchor?.mate !== undefined) {
      after = { fen, mate: anchor.mate, depth: DEEP_DEPTH };
    } else if (anchor?.cp !== undefined) {
      after = { fen, cp: anchor.cp, depth: DEEP_DEPTH };
    } else {
      // Drift: the side that moved usually gives up a few centipawns.
      const prevCp = before.cp ?? 0;
      const sign = color === 'white' ? -1 : 1;
      const drift = sign * Math.round(rand() * 22) + Math.round((rand() - 0.5) * 12);
      after = { fen, cp: prevCp + drift, depth: SHALLOW_DEPTH };
    }

    const wBefore = whiteWinProb(before);
    const wAfter = whiteWinProb(after);
    const winProbBefore = color === 'white' ? wBefore : 1 - wBefore;
    const winProbAfter = color === 'white' ? wAfter : 1 - wAfter;
    const winProbLoss = Math.max(0, winProbBefore - winProbAfter);
    const label = labelFor(winProbLoss);
    const alternative = legal.find((m) => m.lan !== uci);
    const bestMoveUci =
      label === 'best' || !alternative ? uci : `${alternative.from}${alternative.to}${alternative.promotion ?? ''}`;

    moves.push({
      ply,
      san,
      uci,
      color,
      phase: phaseFor(fen, ply, f.openingPly),
      before: { ...before, bestMoveUci },
      after,
      winProbBefore,
      winProbAfter,
      winProbLoss,
      label,
    });
    before = after;
  });

  const summary = summarize(game, moves);
  const analysis: GameAnalysis = {
    gameId: game.id,
    engine: 'stockfish-19-lite-single (mock)',
    analyzedAt: now - Math.max(0, f.daysAgo - 0.5) * DAY_MS,
    summary,
  };
  if (keepMoves) analysis.moves = moves;
  return analysis;
}

function summarize(game: Game, moves: MoveEval[]): GameSummary {
  const mine = moves.filter((m) => m.color === game.playerColor);
  const counts: Record<MoveLabel, number> = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const m of mine) counts[m.label] += 1;
  const accuracy =
    mine.length === 0 ? 100 : mine.reduce((sum, m) => sum + moveAccuracy(m.winProbLoss), 0) / mine.length;
  const firstMistake = mine.find((m) => m.label === 'mistake' || m.label === 'blunder');
  const worst = mine.reduce<MoveEval | undefined>(
    (acc, m) => (m.winProbLoss > (acc?.winProbLoss ?? 0) ? m : acc),
    undefined,
  );
  const summary: GameSummary = {
    gameId: game.id,
    accuracy: Math.round(accuracy * 10) / 10,
    counts,
  };
  if (firstMistake) {
    summary.firstMistakePly = firstMistake.ply;
    summary.firstMistakePhase = firstMistake.phase;
  }
  if (worst) summary.decisivePhase = worst.phase;
  return summary;
}
