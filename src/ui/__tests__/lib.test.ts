import { buildPositions } from '../lib/chess';
import { formatClock, formatEval, moveNumberLabel, whiteShare } from '../lib/format';
import { GAME_FIXTURES } from '../mocks/fixtures';
import { createMockServices } from '../mocks/mockServices';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('format helpers', () => {
  it('formats evals from White’s view', () => {
    expect(formatEval({ fen: START, cp: 35, depth: 10 })).toBe('+0.35');
    expect(formatEval({ fen: START, cp: -120, depth: 10 })).toBe('−1.20');
    expect(formatEval({ fen: START, cp: 0, depth: 10 })).toBe('0.00');
    expect(formatEval({ fen: START, mate: 3, depth: 10 })).toBe('M3');
    expect(formatEval({ fen: START, mate: -2, depth: 10 })).toBe('−M2');
  });

  it('clamps the eval bar at ±10 pawns and pins mates', () => {
    expect(whiteShare({ fen: START, cp: 0, depth: 1 })).toBe(0.5);
    expect(whiteShare({ fen: START, cp: 5000, depth: 1 })).toBe(1);
    expect(whiteShare({ fen: START, cp: -5000, depth: 1 })).toBe(0);
    expect(whiteShare({ fen: START, mate: 2, depth: 1 })).toBe(1);
    expect(whiteShare({ fen: START, mate: -1, depth: 1 })).toBe(0);
    // Mated position: side to move (White here) has lost.
    expect(whiteShare({ fen: START, mate: 0, depth: 1 })).toBe(0);
  });

  it('numbers moves by ply', () => {
    expect(moveNumberLabel(1)).toBe('1.');
    expect(moveNumberLabel(2)).toBe('1…');
    expect(moveNumberLabel(19)).toBe('10.');
  });

  it('formats clocks', () => {
    expect(formatClock(65_000)).toBe('1:05');
    expect(formatClock(3_725_000)).toBe('1:02:05');
  });
});

describe('buildPositions', () => {
  it('stops at an illegal move instead of throwing', () => {
    const positions = buildPositions(['e4', 'e5', 'Ke3']);
    expect(positions).toHaveLength(3);
    expect(positions[1]).toMatchObject({ from: 'e2', to: 'e4' });
  });
});

describe('mock fixtures', () => {
  it('are all legal games', () => {
    for (const f of GAME_FIXTURES) {
      const sans = f.moves.split(' ');
      expect(buildPositions(sans), f.siteGameId).toHaveLength(sans.length + 1);
    }
  });

  it('carry a MoveEval for every ply of fully analyzed games', async () => {
    const services = createMockServices();
    for (const f of GAME_FIXTURES.filter((x) => x.analysis === 'full')) {
      const id = `${f.site}:${f.siteGameId}`;
      const [game, analysis] = await Promise.all([services.repo.getGame(id), services.repo.getAnalysis(id)]);
      expect(analysis?.moves).toHaveLength(game?.sanMoves.length ?? -1);
      expect(analysis?.moves?.map((m) => m.ply)).toEqual(game?.sanMoves.map((_, i) => i + 1));
    }
  });
});
