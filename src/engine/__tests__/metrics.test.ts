import { LABEL_THRESHOLDS } from '@/core/constants';
import { gameAccuracy, moveAccuracy } from '../accuracy';
import { labelMove } from '../labels';
import { classifyPhase, nonPawnMaterial } from '../phase';
import { cpToWinProb, winProbFor, winProbWhite } from '../winProb';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const W = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
const B = '4k3/8/8/8/8/8/8/4K3 b - - 0 1';

describe('winProb', () => {
  it('is 50% at equality and symmetric', () => {
    expect(cpToWinProb(0)).toBe(0.5);
    expect(cpToWinProb(150) + cpToWinProb(-150)).toBeCloseTo(1, 12);
  });

  it('follows the Lichess logistic curve', () => {
    expect(cpToWinProb(100)).toBeCloseTo(1 / (1 + Math.exp(-0.368208)), 12);
    expect(cpToWinProb(300)).toBeCloseTo(0.7514, 3);
  });

  it('clamps centipawns to ±1000', () => {
    expect(cpToWinProb(5000)).toBe(cpToWinProb(1000));
    expect(cpToWinProb(-5000)).toBe(cpToWinProb(-1000));
    expect(cpToWinProb(1000)).toBeLessThan(1);
  });

  it('gives mates to the mating side', () => {
    expect(winProbWhite({ fen: W, mate: 3 })).toBe(1);
    expect(winProbWhite({ fen: W, mate: -1 })).toBe(0);
    expect(winProbFor({ fen: B, mate: -2 }, 'black')).toBe(1);
  });

  it('resolves mate 0 from the side to move (that side is mated)', () => {
    expect(winProbWhite({ fen: B, mate: 0 })).toBe(1);
    expect(winProbWhite({ fen: W, mate: 0 })).toBe(0);
  });

  it('converts to the requested color', () => {
    expect(winProbFor({ fen: W, cp: 100 }, 'white') + winProbFor({ fen: W, cp: 100 }, 'black')).toBeCloseTo(1, 12);
  });
});

describe('labelMove', () => {
  it('labels the engine move as best regardless of loss', () => {
    expect(labelMove(0.3, 'e2e4', 'e2e4')).toBe('best');
  });

  it('uses the thresholds, inclusive at each boundary', () => {
    expect(labelMove(0, 'e2e4', 'd2d4')).toBe('good');
    expect(labelMove(LABEL_THRESHOLDS.inaccuracy - 0.001, 'e2e4')).toBe('good');
    expect(labelMove(LABEL_THRESHOLDS.inaccuracy, 'e2e4')).toBe('inaccuracy');
    expect(labelMove(LABEL_THRESHOLDS.mistake, 'e2e4')).toBe('mistake');
    expect(labelMove(LABEL_THRESHOLDS.blunder, 'e2e4')).toBe('blunder');
    expect(labelMove(0.9, 'e2e4', 'd2d4')).toBe('blunder');
  });
});

describe('classifyPhase', () => {
  it('counts non-pawn material of both sides', () => {
    expect(nonPawnMaterial(START)).toBe(62);
    expect(nonPawnMaterial(W)).toBe(0);
  });

  it('is opening in the first 20 plies with full material', () => {
    expect(classifyPhase(START, 1)).toBe('opening');
    expect(classifyPhase(START, 20)).toBe('opening');
    expect(classifyPhase(START, 21)).toBe('middlegame');
  });

  it('extends the opening to the named-opening ply', () => {
    expect(classifyPhase(START, 24, 26)).toBe('opening');
    expect(classifyPhase(START, 27, 26)).toBe('middlegame');
    expect(classifyPhase(START, 15, 8)).toBe('opening');
  });

  it('is endgame at 26 or less, even early', () => {
    // Each side: R + B + N + N (14) → 28: not yet.
    const rookMinorsx2 = 'r1b1k1n1/pppppppp/2n5/8/8/2N5/PPPPPPPP/R1B1K1N1 w - - 0 30';
    expect(nonPawnMaterial(rookMinorsx2)).toBe(28);
    expect(classifyPhase(rookMinorsx2, 60)).toBe('middlegame');
    // Each side: R + B + N (11) → 22.
    const rookBishopKnight = 'r1b1k1n1/pppppppp/8/8/8/8/PPPPPPPP/R1B1K1N1 w - - 0 30';
    expect(classifyPhase(rookBishopKnight, 60)).toBe('endgame');
    expect(classifyPhase(rookBishopKnight, 5)).toBe('endgame');
    // Exactly 26: Q+R (14) vs Q+N (12).
    expect(classifyPhase('q2rk3/8/8/8/8/8/8/Q2NK3 w - - 0 40', 80)).toBe('endgame');
  });
});

describe('accuracy', () => {
  it('scores ~100 for no loss and drops with the win% loss', () => {
    expect(moveAccuracy(0.6, 0.6)).toBeCloseTo(99.9999, 3);
    expect(moveAccuracy(0.6, 0.5)).toBeCloseTo(103.1668 * Math.exp(-0.4354) - 3.1669, 9);
    expect(moveAccuracy(0.6, 0.5)).toBeLessThan(moveAccuracy(0.6, 0.55));
  });

  it('clamps to 0..100', () => {
    expect(moveAccuracy(0.4, 0.9)).toBe(100);
    expect(moveAccuracy(1, 0)).toBe(0);
  });

  it('averages moves arithmetically', () => {
    expect(gameAccuracy([100, 80, 60])).toBe(80);
    expect(gameAccuracy([])).toBe(100);
  });
});
