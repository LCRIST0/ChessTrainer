import type { Color, Game, GamePhase, MoveEval } from '@/core/types';
import { moveAccuracy } from '../accuracy';
import { rebuildSummary, summarize } from '../summary';

const base = { san: 'x', uci: 'a1a2', before: { fen: '', depth: 1 }, after: { fen: '', depth: 1 } };

function move(ply: number, phase: GamePhase, winProbBefore: number, winProbLoss: number): MoveEval {
  const color: Color = ply % 2 === 1 ? 'white' : 'black';
  return {
    ...base,
    ply,
    color,
    phase,
    winProbBefore,
    winProbAfter: winProbBefore - winProbLoss,
    winProbLoss,
    label: winProbLoss >= 0.2 ? 'blunder' : winProbLoss >= 0.1 ? 'mistake' : 'good',
  };
}

const acc = (m: MoveEval) => moveAccuracy(m.winProbBefore, m.winProbBefore - m.winProbLoss);
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

// White's moves: plies 1..9 in the opening, 11..15 middlegame, 17..19 endgame.
// Theory (loss 0) covers plies 1..6, as the analyzer would have saved it.
const MOVES: MoveEval[] = Array.from({ length: 20 }, (_, i) => {
  const ply = i + 1;
  const phase: GamePhase = ply <= 10 ? 'opening' : ply <= 16 ? 'middlegame' : 'endgame';
  const loss = ply <= 6 ? 0 : [0.02, 0.15, 0.05, 0.3][ply % 4]!;
  return move(ply, phase, 0.55, loss);
});

describe('summarize phase fields', () => {
  it('excludes theory moves from the opening accuracy and counts the rest', () => {
    const s = summarize('g', MOVES, 'white', 6);
    const white = MOVES.filter((m) => m.color === 'white');
    const openingOut = white.filter((m) => m.phase === 'opening' && m.ply > 6);
    expect(openingOut.map((m) => m.ply)).toEqual([7, 9]);

    expect(s.theoryPly).toBe(6);
    expect(s.phaseMoves).toEqual({ opening: 2, middlegame: 3, endgame: 2 });
    expect(s.phaseAccuracy!.opening).toBeCloseTo(mean(openingOut.map(acc)), 12);
    expect(s.phaseAccuracy!.middlegame).toBeCloseTo(mean(white.filter((m) => m.phase === 'middlegame').map(acc)), 12);
    expect(s.phaseAccuracy!.endgame).toBeCloseTo(mean(white.filter((m) => m.phase === 'endgame').map(acc)), 12);
    // The game accuracy is unchanged: it still includes the theory moves.
    expect(s.accuracy).toBeCloseTo(mean(white.map(acc)), 12);
  });

  it('counts every opening move when there is no theory', () => {
    const s = summarize('g', MOVES, 'black', 0);
    expect(s.theoryPly).toBe(0);
    expect(s.phaseMoves).toEqual({ opening: 5, middlegame: 3, endgame: 2 });
  });

  it('omits the opening when every opening move was theory', () => {
    const s = summarize('g', MOVES, 'white', 10);
    expect(s.phaseAccuracy).not.toHaveProperty('opening');
    expect(s.phaseMoves).not.toHaveProperty('opening');
    expect(Object.keys(s.phaseAccuracy!)).toEqual(['middlegame', 'endgame']);
  });

  it('omits a phase the game never reached, instead of 0 or NaN', () => {
    const short = MOVES.filter((m) => m.ply <= 12);
    const s = summarize('g', short, 'white', 0);
    expect(s.phaseMoves).toEqual({ opening: 5, middlegame: 1 });
    expect(s.phaseAccuracy).not.toHaveProperty('endgame');
    for (const v of Object.values(s.phaseAccuracy!)) expect(Number.isFinite(v)).toBe(true);
  });

  it('keeps theory moves outside the opening phase in their phase', () => {
    // An early mass trade can classify a theory move as endgame; only the opening drops theory.
    const moves = [move(1, 'opening', 0.55, 0), move(3, 'endgame', 0.55, 0), move(5, 'endgame', 0.55, 0.15)];
    const s = summarize('g', moves, 'white', 4);
    expect(s.phaseMoves).toEqual({ endgame: 2 });
  });
});

describe('rebuildSummary', () => {
  const game = { id: 'lichess:x', playerColor: 'white', openingPly: 6 } as Game;

  it('uses game.openingPly as theoryPly', () => {
    expect(rebuildSummary(game, MOVES)).toEqual(summarize('lichess:x', MOVES, 'white', 6));
  });

  it('treats a missing openingPly as no theory', () => {
    const noBook = { ...game, openingPly: undefined };
    expect(rebuildSummary(noBook, MOVES)).toEqual(summarize('lichess:x', MOVES, 'white', 0));
    expect(rebuildSummary(noBook, MOVES).theoryPly).toBe(0);
  });
});
