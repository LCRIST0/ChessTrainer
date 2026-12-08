import type { RepertoireEdge } from '@/core/types';
import { captureLogs } from '@/engine/__tests__/logCapture';
import { createRepertoireBuilder } from '../builder';
import { compareOpponentMoves, createPracticeService } from '../practice';
import { cardId, edgeFromPlayed, INITIAL_FEN, playMove } from '../tree';
import { epdAfter, fenAfter, FakeExplorer, FakeGuides, FakeJudge, MemoryRepertoireStore, ScriptedEngine } from './fakes';

const NOW = Date.UTC(2026, 11, 8, 12);

/**
 * White: 1. e4, answering 1...c5 (share 0.5) with 2. Nf3, and also covering
 * 1...e5 and 1...c6 (share 0.3 each, so the tie goes to SAN order).
 */
async function setup() {
  const store = new MemoryRepertoireStore();
  let t = NOW;
  const builder = createRepertoireBuilder({ store, explorer: new FakeExplorer(), engine: new ScriptedEngine(), now: () => t, newId: () => 'rep1' });
  const rep = await builder.createFromOpening({ name: 'Open', color: 'white', startSan: ['e4', 'c5', 'Nf3'], source: 'catalog' });
  const afterE4 = fenAfter(['e4']);
  const c5 = [...store.edges.values()].find((e) => e.san === 'c5')!;
  const extra = ['e5', 'c6'].map((san) => edgeFromPlayed(rep.id, 'white', playMove(afterE4, san)!, 'explorer', 2, 0.3));
  await store.putEdges([{ ...c5, share: 0.5 }, ...extra]);
  const judge = new FakeJudge();
  const guides = new FakeGuides();
  const practice = createPracticeService({ store, judge, guides, now: () => t });
  return { store, builder, rep, judge, guides, practice, afterE4, clock: { set: (v: number) => (t = v) } };
}

function opponentEdges(store: MemoryRepertoireStore): RepertoireEdge[] {
  return [...store.edges.values()].filter((e) => e.side === 'opponent');
}

describe('compareOpponentMoves', () => {
  const e = (san: string, practiced?: number, share?: number) =>
    ({ san, ...(practiced !== undefined ? { practiced } : {}), ...(share !== undefined ? { share } : {}) }) as RepertoireEdge;

  it('orders by least practiced, then higher share, then SAN', () => {
    const sorted = [e('e5', 1, 0.9), e('c6', 0, 0.3), e('d5', 0), e('c5', 0, 0.5), e('b6', 0, 0.3)].sort(compareOpponentMoves);
    expect(sorted.map((x) => x.san)).toEqual(['c5', 'b6', 'c6', 'd5', 'e5']);
  });
});

describe('practice', () => {
  const logs = captureLogs();

  it('rotates through the opponent branches over runs and counts them', async () => {
    const { store, practice, rep, afterE4 } = await setup();
    const picks: string[] = [];
    for (let i = 0; i < 6; i++) picks.push((await practice.nextOpponentMove(rep.id, afterE4))!.san);
    expect(picks).toEqual(['c5', 'c6', 'e5', 'c5', 'c6', 'e5']);
    expect(opponentEdges(store).map((e) => e.practiced)).toEqual([2, 2, 2]);
    expect(logs.entries('practice.opponent').map((l) => [l.level, l.data?.san])).toEqual(picks.map((san) => ['debug', san]));
  });

  it('returns the edge with its new practiced count, and undefined at the end of the line', async () => {
    const { practice, rep, afterE4 } = await setup();
    expect(await practice.nextOpponentMove(rep.id, afterE4)).toMatchObject({ san: 'c5', practiced: 1, side: 'opponent' });
    expect(await practice.nextOpponentMove(rep.id, fenAfter(['e4', 'c5', 'Nf3']))).toBeUndefined();
    // A user-to-move position has no opponent replies.
    expect(await practice.nextOpponentMove(rep.id, INITIAL_FEN)).toBeUndefined();
  });

  it('coverage counts opponent moves practiced at least once', async () => {
    const { practice, rep, afterE4 } = await setup();
    expect(await practice.coverage(rep.id)).toEqual({ practiced: 0, total: 3 });
    await practice.nextOpponentMove(rep.id, afterE4);
    await practice.nextOpponentMove(rep.id, afterE4);
    expect(await practice.coverage(rep.id)).toEqual({ practiced: 2, total: 3 });
    await practice.nextOpponentMove(rep.id, afterE4);
    await practice.nextOpponentMove(rep.id, afterE4);
    expect(await practice.coverage(rep.id)).toEqual({ practiced: 3, total: 3 });
    expect(await practice.coverage('nope')).toEqual({ practiced: 0, total: 0 });
  });

  it('the repertoire move is accepted without the engine, with the guide reason', async () => {
    const { practice, rep, judge, guides, store } = await setup();
    guides.explainAt(['e4', 'c5'], 'Nf3', 'Prepares d4 to open the centre.');
    const fen = fenAfter(['e4', 'c5']);
    const check = await practice.checkUserMove(rep.id, fen, 'g1f3');
    expect(check).toMatchObject({ kind: 'repertoire', expected: { san: 'Nf3', practiced: 1 }, why: 'Prepares d4 to open the centre.' });
    expect(check).not.toHaveProperty('verdict');
    expect(judge.calls).toHaveLength(0);
    expect([...store.edges.values()].find((e) => e.san === 'Nf3')?.practiced).toBe(1);
    expect(logs.one('practice.move').data).toMatchObject({ kind: 'repertoire', ply: 3 });
  });

  it('another fine move is playable and leaves the card alone', async () => {
    const { practice, rep, judge, store } = await setup();
    judge.loss('Nc3', 0.03);
    const id = cardId(rep.id, epdAfter(['e4', 'c5']));
    const before = store.cards.get(id)!;
    const controller = new AbortController();
    const check = await practice.checkUserMove(rep.id, fenAfter(['e4', 'c5']), 'Nc3', { signal: controller.signal });
    expect(check).toMatchObject({ kind: 'playable', expected: { san: 'Nf3' }, verdict: { san: 'Nc3', winProbLoss: 0.03 } });
    expect(judge.calls[0]?.signal).toBe(controller.signal);
    expect(store.cards.get(id)).toEqual(before);
    expect(logs.one('practice.move').data).toMatchObject({ kind: 'playable', ply: 3 });
  });

  it('a mistake makes that card due now and keeps its other FSRS fields', async () => {
    const { practice, rep, judge, store, builder, clock } = await setup();
    judge.loss('Qh5', 0.12);
    const id = cardId(rep.id, epdAfter(['e4', 'c5']));
    const card = store.cards.get(id)!;
    await store.putCards([{ ...card, fsrs: { ...card.fsrs, due: NOW + 10 * 86_400_000, state: 2, reps: 4, stability: 12 } }]);
    const nf3 = [...store.edges.values()].find((e) => e.san === 'Nf3')!;
    await builder.setNote(nf3.id, 'Knight first, then d4.');

    clock.set(NOW + 5000);
    const check = await practice.checkUserMove(rep.id, fenAfter(['e4', 'c5']), 'Qh5');
    expect(check).toMatchObject({ kind: 'mistake', verdict: { winProbLoss: 0.12, label: 'mistake' }, why: 'Knight first, then d4.' });
    expect(store.cards.get(id)!.fsrs).toMatchObject({ due: NOW + 5000, state: 2, reps: 4, stability: 12 });
    // The other card is untouched.
    expect(store.cards.get(cardId(rep.id, epdAfter([])))!.fsrs.due).toBe(NOW);
    expect(logs.one('practice.move').data).toMatchObject({ kind: 'mistake' });
  });

  it('undefined where the repertoire has no user move; illegal moves throw', async () => {
    const { practice, rep } = await setup();
    expect(await practice.checkUserMove(rep.id, fenAfter(['e4', 'e5']), 'Nf3')).toBeUndefined();
    await expect(practice.checkUserMove(rep.id, fenAfter(['e4', 'c5']), 'Ke3')).rejects.toThrow(/not a legal move/);
  });
});
