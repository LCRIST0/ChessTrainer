import { vi } from 'vitest';
import type { GameRepository } from '@/core/contracts';
import type { Game, GameAnalysis, MoveEval } from '@/core/types';
import { backfillSummaries, normalizeTheoryMoves } from './backfill';

const pos = (best?: string) => ({ fen: 'x', cp: 0, depth: 10, bestMoveUci: best });
const move = (ply: number, over: Partial<MoveEval> = {}): MoveEval => ({
  ply,
  san: 'e4',
  uci: 'e2e4',
  color: ply % 2 ? 'white' : 'black',
  phase: 'opening',
  before: pos('d2d4'),
  after: pos(),
  winProbBefore: 0.5,
  winProbAfter: 0.4,
  winProbLoss: 0.1,
  label: 'mistake',
  ...over,
});

const game = (over: Partial<Game> = {}): Game =>
  ({ id: 'g1', playerColor: 'white', openingPly: 2, sanMoves: [], pgn: '', ...over }) as Game;

describe('normalizeTheoryMoves', () => {
  it('zeroes losses and relabels moves inside theory only', () => {
    const out = normalizeTheoryMoves(game(), [move(1), move(2), move(3)]);
    expect(out.map((m) => [m.winProbLoss, m.label])).toEqual([
      [0, 'good'],
      [0, 'good'],
      [0.1, 'mistake'],
    ]);
  });
});

describe('backfillSummaries', () => {
  it('rebuilds summaries that lack phase fields and skips the rest', async () => {
    const old: GameAnalysis = {
      gameId: 'g1',
      engine: 'e',
      analyzedAt: 1,
      moves: [move(1), move(2), move(3)],
      summary: { gameId: 'g1', accuracy: 50, counts: { best: 0, good: 0, inaccuracy: 0, mistake: 2, blunder: 0 } },
    };
    const fresh: GameAnalysis = { ...old, gameId: 'g2', summary: { ...old.summary, gameId: 'g2', theoryPly: 0 } };
    const pruned: GameAnalysis = { gameId: 'g3', engine: 'e', analyzedAt: 1, summary: old.summary };
    const analyses = new Map([
      ['g1', old],
      ['g2', fresh],
      ['g3', pruned],
    ]);
    const saved: GameAnalysis[] = [];
    const repo = {
      getAnalyzedWindow: vi.fn(async () => [game(), game({ id: 'g2' }), game({ id: 'g3' })]),
      getAnalysis: vi.fn(async (id: string) => analyses.get(id)),
      saveAnalysis: vi.fn(async (a: GameAnalysis) => void saved.push(a)),
    } as unknown as GameRepository;

    expect(await backfillSummaries(repo)).toBe(1);
    expect(saved).toHaveLength(1);
    const s = saved[0]!.summary;
    expect(s.theoryPly).toBe(2);
    expect(s.phaseAccuracy).toBeDefined();
    expect(s.phaseMoves?.opening).toBe(1); // ply 3 only: plies 1-2 are theory
    // Ply 1 (White, theory) loses its mistake label; ply 3 (White, after theory) keeps it.
    expect(s.counts.mistake).toBe(1);
  });
});
