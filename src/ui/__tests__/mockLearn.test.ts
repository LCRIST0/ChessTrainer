import { Chess } from 'chess.js';
import type { DetectedLine } from '@/core/contracts';
import { MOCK_GUIDES } from '../mocks/mockGuides';
import { mockVerdict } from '../mocks/mockLearn';
import { createMockServices } from '../mocks/mockServices';
import { START_FEN, epdOf, playTyped } from '../lib/openings';

const services = (over = {}) =>
  createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, seedRepertoires: false, ...over });

const fenAfter = (sans: string[]) => {
  const chess = new Chess();
  for (const san of sans) chess.move(san);
  return chess.fen();
};

/** Caro-Kann Classical from "games", where the usual 4…Bf5 is flagged in favor of 4…Nd7. */
function flaggedLine(): DetectedLine {
  const san = ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6'];
  let fen = START_FEN;
  const edges = san.map((s, i) => {
    const played = playTyped(fen, s)!;
    const side = i % 2 === 1 ? ('user' as const) : ('opponent' as const);
    const edge = {
      fromEpd: epdOf(fen),
      fromFen: fen,
      toEpd: epdOf(played.fen),
      san: played.san,
      uci: played.uci,
      ply: i + 1,
      side,
      origin: 'games' as const,
      ...(s === 'Bf5' ? { engineWarning: { winProbLoss: 0.08, betterSan: 'Nd7' } } : {}),
    };
    fen = played.fen;
    return edge;
  });
  return { color: 'black', family: 'Caro-Kann Defense', name: 'Caro-Kann Defense: Classical Variation', games: 9, results: { games: 9, wins: 3, draws: 1, losses: 5, score: 3.5 / 9 }, edges };
}

describe('learn mocks', () => {
  it('ships two complete guides whose main lines are legal', () => {
    expect(MOCK_GUIDES.map((g) => g.id)).toEqual(['caro-kann-black', 'italian-white']);
    for (const g of MOCK_GUIDES) {
      const chess = new Chess();
      for (const m of g.mainLine) {
        expect(() => chess.move(m.san)).not.toThrow();
        expect(m.why.length).toBeGreaterThan(10);
      }
      expect(g.mainLine.slice(0, g.startSan.length).map((m) => m.san)).toEqual(g.startSan);
      for (const list of [g.goals, g.plans, g.pitfalls]) expect(list.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('finds a guide by family or start moves, for the same color only, and explains moves', async () => {
    const s = services();
    const rep = (name: string, color: 'white' | 'black', startSan: string[] = []) => ({ id: 'r', name, color, startSan, source: 'catalog' as const, createdAt: 0, updatedAt: 0 });
    expect((await s.guides.forRepertoire(rep('Caro-Kann Defense: Advance Variation', 'black')))?.id).toBe('caro-kann-black');
    expect((await s.guides.forRepertoire(rep('My line', 'white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'])))?.id).toBe('italian-white');
    expect(await s.guides.forRepertoire(rep('Caro-Kann Defense', 'white'))).toBeUndefined();
    expect(await s.guides.forRepertoire(rep('Scotch Game', 'black'))).toBeUndefined();
    // 1.e4 is in both guides; the White guide explains White's move.
    expect(await s.guides.explain(epdOf(START_FEN), 'e4')).toMatchObject({ guideId: 'italian-white' });
    expect((await s.guides.explain(epdOf(fenAfter(['e4'])), 'c6'))?.why).toMatch(/Prepares …d5/);
    expect(await s.guides.explain(epdOf(fenAfter(['e4'])), 'a6')).toBeUndefined();
  });

  it('judges deterministically: best, playable theory, off-book mistakes', () => {
    const afterE4 = fenAfter(['e4']);
    const best = mockVerdict(afterE4, 'e5');
    expect(best).toMatchObject({ san: 'e5', bestSan: 'e5', winProbLoss: 0, label: 'best' });
    const playable = mockVerdict(afterE4, 'c6');
    expect(playable.winProbLoss).toBeGreaterThan(0);
    expect(playable.winProbLoss).toBeLessThan(0.05);
    const mistake = mockVerdict(afterE4, 'a6');
    expect(mistake.winProbLoss).toBeGreaterThanOrEqual(0.05);
    // Black moved, so the eval after Black's worse move is better for White than after the best move.
    expect(mistake.after.cp!).toBeGreaterThan(mistake.best.cp!);
    expect(mockVerdict(afterE4, 'a6')).toEqual(mistake);
    expect(() => mockVerdict(afterE4, 'Ke2')).toThrow(/not a legal move/);
  });

  it('replaces flagged moves from games with the engine move and remembers what changed', async () => {
    const s = services();
    const rep = await s.builder.createFromDetected(flaggedLine());
    const edges = await s.repertoires.listEdges(rep.id);
    const fixed = edges.find((e) => e.ply === 8)!;
    expect(fixed).toMatchObject({ san: 'Nd7', origin: 'engine', replacedFrom: { san: 'Bf5', winProbLoss: 0.08 } });
    expect(fixed.engineWarning).toBeUndefined();
    // The moves that followed the old 4…Bf5 are gone.
    expect(edges.map((e) => e.san)).not.toContain('Bg6');
    // The judge agrees with the repertoire about the replaced move.
    const verdict = await s.judge.judge(fixed.fromFen, 'Bf5');
    expect(verdict).toMatchObject({ winProbLoss: 0.08, bestSan: 'Nd7', label: 'inaccuracy' });
  });

  it('practice rotates opponent branches, checks moves and reports coverage', async () => {
    const s = services();
    const rep = await s.builder.createFromOpening({ name: 'Caro', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
    const afterC6 = fenAfter(['e4', 'c6']);
    await s.builder.addOpponentMove(rep.id, afterC6, 'd4');
    await s.builder.addOpponentMove(rep.id, afterC6, 'Nc3');
    expect(await s.practice.coverage(rep.id)).toEqual({ practiced: 0, total: 3 });

    expect((await s.practice.nextOpponentMove(rep.id, START_FEN))?.san).toBe('e4');
    const first = (await s.practice.nextOpponentMove(rep.id, afterC6))!.san;
    const second = (await s.practice.nextOpponentMove(rep.id, afterC6))!.san;
    expect([first, second].sort()).toEqual(['Nc3', 'd4']);
    expect(await s.practice.coverage(rep.id)).toEqual({ practiced: 3, total: 3 });
    expect(await s.practice.nextOpponentMove(rep.id, fenAfter(['e4', 'c6', 'd4']))).toBeUndefined();

    const afterE4 = fenAfter(['e4']);
    expect(await s.practice.checkUserMove(rep.id, afterE4, 'c6')).toMatchObject({ kind: 'repertoire', expected: { san: 'c6' } });
    const playable = await s.practice.checkUserMove(rep.id, afterE4, 'e5');
    expect(playable).toMatchObject({ kind: 'playable', verdict: { san: 'e5' } });
    expect(playable?.why).toMatch(/Prepares …d5/);
    const card = (await s.repertoires.listCards({ repertoireId: rep.id }))[0]!;
    await s.repertoires.putCards([{ ...card, fsrs: { ...card.fsrs, due: Date.now() + 86_400_000 } }]);
    expect(await s.practice.checkUserMove(rep.id, afterE4, 'a6')).toMatchObject({ kind: 'mistake' });
    // A mistake makes the position's card due now.
    expect((await s.repertoires.listCards({ repertoireId: rep.id }))[0]!.fsrs.due).toBeLessThanOrEqual(Date.now());
    expect(await s.practice.checkUserMove(rep.id, fenAfter(['e4', 'c6', 'd4']), 'd5')).toBeUndefined();
  });

  it('reviews a playable move as hard, with the verdict and the reason', async () => {
    const s = services();
    await s.builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], source: 'catalog' });
    const [card] = await s.training.dueCards();
    const outcome = await s.training.review(card!.id, 'd4');
    expect(outcome).toMatchObject({ correct: false, playable: true, grade: 'hard', expectedSan: 'e4', verdict: { san: 'd4' } });
    expect(outcome.why).toMatch(/center/);
  });
});
