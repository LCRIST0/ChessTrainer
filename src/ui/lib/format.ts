import type { Color, GamePhase, MoveLabel, PositionEval, Result, Site, TimeClass } from '@/core/types';

export const SITE_NAMES: Record<Site, string> = { lichess: 'Lichess', chesscom: 'Chess.com' };

export const TIME_CLASS_NAMES: Record<TimeClass, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  correspondence: 'Correspondence',
};

export const RESULT_NAMES: Record<Result, string> = { win: 'Win', loss: 'Loss', draw: 'Draw' };

export const COLOR_NAMES: Record<Color, string> = { white: 'White', black: 'Black' };

export const PHASE_NAMES: Record<GamePhase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
};

export const LABEL_NAMES: Record<MoveLabel, string> = {
  best: 'Best',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

export const LABEL_ORDER: readonly MoveLabel[] = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];

/** Annotation glyphs so labels are not conveyed by color alone. */
export const LABEL_MARKERS: Record<MoveLabel, string> = {
  best: '',
  good: '',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

/** Full-move number of a 1-based ply. */
export function moveNumber(ply: number): number {
  return Math.ceil(ply / 2);
}

/** "12." for White's ply, "12…" for Black's. */
export function moveNumberLabel(ply: number): string {
  return ply % 2 === 1 ? `${moveNumber(ply)}.` : `${moveNumber(ply)}…`;
}

export function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** Clamp used by the eval bar, in centipawns (±10 pawns). */
export const EVAL_CLAMP_CP = 1000;

/** Side to move in a FEN, used to orient a "mate 0" (already mated) score. */
function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'black' : 'white';
}

/**
 * Text for an evaluation from White's view: "+0.35", "−1.20", "M3" (White
 * mates), "−M2" (Black mates). A mated position shows "#".
 */
export function formatEval(ev: PositionEval, digits = 2): string {
  if (ev.mate !== undefined) {
    if (ev.mate === 0) return '#';
    return ev.mate > 0 ? `M${ev.mate}` : `−M${Math.abs(ev.mate)}`;
  }
  const pawns = (ev.cp ?? 0) / 100;
  const text = Math.abs(pawns).toFixed(digits);
  if (Number(text) === 0) return (0).toFixed(digits);
  return pawns > 0 ? `+${text}` : `−${text}`;
}

/** Share of the eval bar that belongs to White, 0..1. */
export function whiteShare(ev: PositionEval): number {
  if (ev.mate !== undefined) {
    if (ev.mate === 0) return sideToMove(ev.fen) === 'white' ? 0 : 1;
    return ev.mate > 0 ? 1 : 0;
  }
  const cp = Math.max(-EVAL_CLAMP_CP, Math.min(EVAL_CLAMP_CP, ev.cp ?? 0));
  return 0.5 + cp / (2 * EVAL_CLAMP_CP);
}

/** Readable description of an eval for screen readers. */
export function describeEval(ev: PositionEval): string {
  if (ev.mate !== undefined) {
    if (ev.mate === 0) return `${COLOR_NAMES[sideToMove(ev.fen) === 'white' ? 'black' : 'white']} has delivered mate`;
    const side = ev.mate > 0 ? 'White' : 'Black';
    return `${side} mates in ${Math.abs(ev.mate)}`;
  }
  return `${formatEval(ev)} pawns from White's view`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
