import { DAY_MS, NEW_CARDS_PER_DAY } from '@/core/constants';
import type { Game, TrainingCard } from '@/core/types';
import { captureLogs } from '@/engine/__tests__/logCapture';
import { createRepertoireBuilder } from '../builder';
import { emptyFsrsState } from '../fsrs';
import { cardId, INITIAL_FEN } from '../tree';
import { createTrainingService, gradeFor, isExpectedMove, startOfDay } from '../training';
import { epdAfter, fenAfter, FakeExplorer, FakeGuides, FakeJudge, MemoryRepertoireStore, ScriptedEngine } from './fakes';

// Local noon, so "today" is the same day in any time zone the tests run in.
const NOW = new Date(2026, 11, 8, 12, 0, 0).getTime();
const MIN = 60_000;

function makeCard(id: string, patch: Partial<TrainingCard> = {}, fsrs: Partial<TrainingCard['fsrs']> = {}): TrainingCard {
  return {
    id: `rep1:${id}`,
    repertoireId: 'rep1',
    fromEpd: id,
    fromFen: INITIAL_FEN,
    lineSan: [],
    expectedSan: 'e4',
    expectedUci: 'e2e4',
    fsrs: { ...emptyFsrsState(NOW - DAY_MS), ...fsrs },
    ...patch,
  };
}

function setup(now = NOW) {
  const store = new MemoryRepertoireStore();
  let t = now;
  const clock = { set: (v: number) => (t = v) };
  const training = createTrainingService({ store, now: () => t });
  return { store, training, clock };
}

describe('answer checking', () => {
  const card = { fromFen: fenAfter(['e4', 'e5']), expectedSan: 'Nf3', expectedUci: 'g1f3' };

  it('accepts the expected move written with marks, in UCI or as plain SAN', () => {
    expect(isExpectedMove(card, 'Nf3')).toBe(true);
    expect(isExpectedMove(card, 'Nf3+')).toBe(true);
    expect(isExpectedMove(card, 'Nf3!')).toBe(true);
    expect(isExpectedMove(card, 'g1f3')).toBe(true);
    expect(isExpectedMove(card, 'Nc3')).toBe(false);
    expect(isExpectedMove(card, 'garbage')).toBe(false);
  });

  it('grades wrong → again, hint → hard, right → good', () => {
    expect(gradeFor(false, false)).toBe('again');
    expect(gradeFor(false, true)).toBe('again');
    expect(gradeFor(true, true)).toBe('hard');
    expect(gradeFor(true, false)).toBe('good');
  });
});

describe('review', () => {
  const logs = captureLogs();

  it('a correct answer on a new card schedules it forward and logs the review', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('a')]);
    const out = await training.review('rep1:a', 'e4', { now: NOW });
    expect(out).toMatchObject({ correct: true, grade: 'good', expectedSan: 'e4' });
    expect(out.nextDue).toBeGreaterThan(NOW);
    const card = store.cards.get('rep1:a')!;
    expect(card.fsrs).toMatchObject({ state: 1, reps: 1, lapses: 0, lastReview: NOW, due: out.nextDue });
    expect(store.logs).toEqual([{ id: 1, cardId: 'rep1:a', at: NOW, grade: 'good', playedSan: 'e4', correct: true, source: 'drill' }]);
    expect(logs.one('trainer.review').data).toMatchObject({ cardId: 'rep1:a', correct: true, grade: 'good' });
  });

  it('good answers move a card to review with growing intervals', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('a')]);
    let t = NOW;
    const intervals: number[] = [];
    for (let i = 0; i < 4; i++) {
      const out = await training.review('rep1:a', 'e4', { now: t });
      intervals.push(out.nextDue - t);
      t = out.nextDue;
    }
    expect(store.cards.get('rep1:a')!.fsrs.state).toBe(2);
    expect(intervals[3]!).toBeGreaterThan(intervals[2]!);
    expect(intervals[2]!).toBeGreaterThan(DAY_MS);
    expect(store.cards.get('rep1:a')!.fsrs.elapsedDays).toBeGreaterThan(0);
  });

  it('a wrong answer on a review card sends it to relearning', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('a')]);
    let t = NOW;
    for (let i = 0; i < 3; i++) t = (await training.review('rep1:a', 'e4', { now: t })).nextDue;
    expect(store.cards.get('rep1:a')!.fsrs.state).toBe(2);

    const out = await training.review('rep1:a', 'd4', { now: t });
    expect(out).toMatchObject({ correct: false, grade: 'again', expectedSan: 'e4' });
    expect(store.cards.get('rep1:a')!.fsrs).toMatchObject({ state: 3, lapses: 1 });
    expect(out.nextDue - t).toBeLessThan(DAY_MS);
    expect(store.logs.at(-1)).toMatchObject({ grade: 'again', correct: false, playedSan: 'd4' });
  });

  it('a hint makes a correct answer hard, with a shorter interval than good', async () => {
    const a = setup();
    const b = setup();
    await a.store.putCards([makeCard('a')]);
    await b.store.putCards([makeCard('a')]);
    const hard = await a.training.review('rep1:a', 'e4', { now: NOW, usedHint: true });
    const good = await b.training.review('rep1:a', 'e4', { now: NOW });
    expect(hard.grade).toBe('hard');
    expect(hard.nextDue).toBeLessThan(good.nextDue);
  });

  it('clears missed-in-game only on a correct answer', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('a', { missedInGameAt: NOW - 1000 })]);
    await training.review('rep1:a', 'd4', { now: NOW });
    expect(store.cards.get('rep1:a')!.missedInGameAt).toBe(NOW - 1000);
    await training.review('rep1:a', 'e4', { now: NOW + MIN });
    expect(store.cards.get('rep1:a')).not.toHaveProperty('missedInGameAt');
  });

  it('rejects unknown cards', async () => {
    const { training } = setup();
    await expect(training.review('rep1:nope', 'e4')).rejects.toThrow(/no longer exists/);
  });
});

describe('dueCards', () => {
  captureLogs();

  it('orders missed-in-game first, then due cards by due time, then new cards', async () => {
    const { store, training } = setup();
    await store.putCards([
      makeCard('new2', { lineSan: ['e4', 'e5'] }),
      makeCard('new1', { lineSan: ['e4'] }),
      makeCard('late', {}, { state: 2, due: NOW - MIN }),
      makeCard('early', {}, { state: 2, due: NOW - DAY_MS }),
      makeCard('learning', {}, { state: 1, due: NOW - 5 * MIN }),
      makeCard('future', {}, { state: 2, due: NOW + DAY_MS }),
      makeCard('missed', { missedInGameAt: NOW - MIN }, { state: 2, due: NOW }),
      makeCard('missedNew', { missedInGameAt: NOW - 2 * MIN }, { state: 0 }),
    ]);
    const ids = (await training.dueCards({ now: NOW })).map((c) => c.fromEpd);
    expect(ids).toEqual(['missedNew', 'missed', 'early', 'learning', 'late', 'new1', 'new2']);
    expect((await training.dueCards({ now: NOW, limit: 3 })).map((c) => c.fromEpd)).toEqual(['missedNew', 'missed', 'early']);
  });

  it('filters by repertoire', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('a'), { ...makeCard('b'), id: 'rep2:b', repertoireId: 'rep2' }]);
    expect((await training.dueCards({ repertoireId: 'rep2', now: NOW })).map((c) => c.id)).toEqual(['rep2:b']);
  });

  it(`introduces at most ${NEW_CARDS_PER_DAY} new cards per day, counting reviews made today`, async () => {
    const { store, training } = setup();
    const cards = Array.from({ length: 15 }, (_, i) => makeCard(`n${String(i).padStart(2, '0')}`));
    // One card was first studied yesterday: reviewing it again today does not use today's allowance.
    const old = makeCard('old', {}, { state: 1, due: NOW - MIN });
    await store.putCards([...cards, old]);
    await store.addReviewLog({ cardId: old.id, at: NOW - DAY_MS, grade: 'good', playedSan: 'e4', correct: true, source: 'drill' });

    expect((await training.dueCards({ now: NOW })).filter((c) => c.fsrs.state === 0)).toHaveLength(NEW_CARDS_PER_DAY);

    await training.review(old.id, 'e4', { now: NOW });
    for (const c of cards.slice(0, 4)) await training.review(c.id, 'e4', { now: NOW });
    // A second review of the same card today counts once.
    await training.review(cards[0]!.id, 'e4', { now: NOW + 15 * MIN });

    const fresh = (await training.dueCards({ now: NOW + 20 * MIN })).filter((c) => c.fsrs.state === 0);
    expect(fresh).toHaveLength(NEW_CARDS_PER_DAY - 4);
    expect((await training.summary({ now: NOW + 20 * MIN })).newToday).toBe(NEW_CARDS_PER_DAY - 4);

    // Tomorrow the allowance is back (11 cards are still new).
    const tomorrow = startOfDay(NOW) + DAY_MS + 9 * 60 * MIN;
    expect((await training.dueCards({ now: tomorrow })).filter((c) => c.fsrs.state === 0)).toHaveLength(NEW_CARDS_PER_DAY);
  });
});

describe('summary', () => {
  captureLogs();

  it('counts due, new, learning and review cards', async () => {
    const { store, training } = setup();
    await store.putCards([
      makeCard('n1'),
      makeCard('n2'),
      makeCard('l1', {}, { state: 1, due: NOW - MIN }),
      makeCard('r1', {}, { state: 2, due: NOW + DAY_MS }),
      makeCard('r2', {}, { state: 3, due: NOW - MIN }),
    ]);
    expect(await training.summary({ now: NOW })).toEqual({ dueNow: 4, newToday: 2, learning: 2, review: 1, total: 5 });
  });

  it('gives the next due time when nothing is due', async () => {
    const { store, training } = setup();
    await store.putCards([makeCard('r1', {}, { state: 2, due: NOW + 3 * DAY_MS }), makeCard('r2', {}, { state: 2, due: NOW + DAY_MS })]);
    expect(await training.summary({ now: NOW })).toMatchObject({ dueNow: 0, nextDue: NOW + DAY_MS });
  });
});

describe('applyGameFeedback', () => {
  const logs = captureLogs();

  // White: 1.e4 e5 2.Nf3 Nc6 3.Bc4, plus 1...c5 2.Nf3.
  async function repertoire() {
    const store = new MemoryRepertoireStore();
    let n = 0;
    const builder = createRepertoireBuilder({
      store,
      explorer: new FakeExplorer(),
      engine: new ScriptedEngine(),
      now: () => NOW - DAY_MS,
      newId: () => `rep${++n}`,
    });
    const rep = await builder.createFromOpening({ name: 'Open games', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], source: 'catalog' });
    await builder.addOpponentMove(rep.id, fenAfter(['e4']), 'c5');
    await builder.setUserMove(rep.id, fenAfter(['e4', 'c5']), 'Nf3');
    const training = createTrainingService({ store, now: () => NOW });
    return { store, builder, training, rep };
  }

  function game(sanMoves: string[], patch: Partial<Game> = {}): Game {
    return {
      id: 'lichess:abc',
      site: 'lichess',
      siteGameId: 'abc',
      url: 'https://lichess.org/abc',
      username: 'me',
      playedAt: NOW - 1000,
      timeClass: 'blitz',
      timeControl: '180+2',
      rated: true,
      playerColor: 'white',
      result: 'win',
      opponentName: 'them',
      pgn: '',
      sanMoves,
      ...patch,
    };
  }

  it('marks a user deviation: card due now, missed in game, logged as a game review', async () => {
    const { store, training, rep } = await repertoire();
    const fb = await training.applyGameFeedback(game(['e4', 'e5', 'Bc4', 'Nf6', 'd3']));
    const id = cardId(rep.id, epdAfter(['e4', 'e5']));
    expect(fb.deviations).toEqual([{ cardId: id, ply: 3, playedSan: 'Bc4', expectedSan: 'Nf3' }]);
    expect(fb.uncovered).toEqual([]);
    expect(store.cards.get(id)).toMatchObject({ missedInGameAt: NOW, fsrs: { due: NOW } });
    expect(store.logs).toEqual([expect.objectContaining({ cardId: id, grade: 'again', correct: false, source: 'game', playedSan: 'Bc4', at: NOW })]);
    expect(logs.one('trainer.game_feedback').data).toMatchObject({ gameId: 'lichess:abc', deviations: 1, uncovered: 0 });

    // The missed card now comes first in drills.
    expect((await training.dueCards({ now: NOW }))[0]!.id).toBe(id);
  });

  it('records an opponent reply the repertoire does not cover, and stops following the game', async () => {
    const { store, training, rep } = await repertoire();
    // 1...e6 is not covered; 2.d4 later would not count as a deviation anyway.
    const fb = await training.applyGameFeedback(game(['e4', 'e6', 'd4', 'd5']));
    expect(fb.deviations).toEqual([]);
    expect(fb.uncovered).toEqual([
      expect.objectContaining({ id: `${rep.id}:${epdAfter(['e4'])}:e6`, repertoireId: rep.id, san: 'e6', ply: 2, count: 1, gameId: 'lichess:abc', fromFen: fenAfter(['e4']) }),
    ]);
    expect(await store.listUncovered(rep.id)).toHaveLength(1);
  });

  it('merges uncovered replies across games without double counting the same game', async () => {
    const { store, training } = await repertoire();
    await training.applyGameFeedback(game(['e4', 'e6']));
    await training.applyGameFeedback(game(['e4', 'e6']));
    const fb = await training.applyGameFeedback(game(['e4', 'e6'], { id: 'lichess:def' }));
    expect(fb.uncovered[0]!.count).toBe(2);
    expect((await store.listUncovered())[0]!.count).toBe(2);
  });

  it('counts a reply at the end of a line as uncovered, but not beyond the repertoire depth', async () => {
    const { training } = await repertoire();
    const fb = await training.applyGameFeedback(game(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']));
    expect(fb.uncovered.map((u) => [u.san, u.ply])).toEqual([['Bc5', 6]]);
  });

  it('ignores opponent replies past the maximum depth', async () => {
    const { store, builder, training, rep } = await repertoire();
    // Extend the main line to the user's 8th move (ply 15): the reply at ply 16 is in range, 17+ is not.
    const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Re1', 'a6', 'a4', 'Ba7'];
    for (let i = 5; i < line.length; i++) {
      const fen = fenAfter(line.slice(0, i));
      if (i % 2 === 0) await builder.setUserMove(rep.id, fen, line[i]!);
      else await builder.addOpponentMove(rep.id, fen, line[i]!);
    }
    await builder.setUserMove(rep.id, fenAfter(line), 'h3');
    expect([...store.edges.values()].some((e) => e.ply === 17)).toBe(true);
    const fb = await training.applyGameFeedback(game([...line, 'h3', 'h6']));
    expect(fb.uncovered).toEqual([]);
    expect(fb.deviations).toEqual([]);
  });

  it('stops when the game leaves the tree', async () => {
    const { store, builder, training, rep } = await repertoire();
    // 2...d6 is uncovered at ply 4; nothing after it is checked even though 3.Bc4 would match.
    const fb = await training.applyGameFeedback(game(['e4', 'c5', 'Nf3', 'd6', 'Bc4']));
    expect(fb.uncovered.map((u) => u.san)).toEqual(['d6']);
    // A user position without a user move ends the tree: later replies are not reported.
    await builder.addOpponentMove(rep.id, fenAfter(['e4', 'c5', 'Nf3']), 'd6');
    const fb2 = await training.applyGameFeedback(game(['e4', 'c5', 'Nf3', 'd6', 'd4', 'Nf6', 'Nc3', 'g6'], { id: 'g2' }));
    expect(fb2).toEqual({ gameId: 'g2', deviations: [], uncovered: [] });
    expect(store.logs).toEqual([]);
  });

  it('ignores games of the other color and moves another repertoire plays', async () => {
    const { store, builder, training } = await repertoire();
    const d4 = await builder.createFromOpening({ name: 'Queen pawn', color: 'white', startSan: ['d4'], source: 'catalog' });
    const fb = await training.applyGameFeedback(game(['d4', 'd5']));
    // 1.d4 is not a deviation from the e4 repertoire; for the d4 one, 1...d5 is uncovered.
    expect(fb.deviations).toEqual([]);
    expect(fb.uncovered.map((u) => [u.repertoireId, u.san])).toEqual([[d4.id, 'd5']]);

    const black = await training.applyGameFeedback(game(['e4', 'e6'], { playerColor: 'black', id: 'g3' }));
    expect(black).toEqual({ gameId: 'g3', deviations: [], uncovered: [] });
    expect(store.logs).toEqual([]);
  });

  it('stops quietly on moves that are not legal from the standard start', async () => {
    const { training } = await repertoire();
    const fb = await training.applyGameFeedback(game(['Nf6', 'e4']));
    expect(fb).toEqual({ gameId: 'lichess:abc', deviations: [], uncovered: [] });
  });
});

describe('review with the engine judge and guides', () => {
  const logs = captureLogs();

  /** White repertoire 1. e4 e5 2. Nf3: cards at the start and after 1. e4 e5. */
  async function setupJudged(opts: { guides?: boolean; judge?: boolean } = {}) {
    const store = new MemoryRepertoireStore();
    const builder = createRepertoireBuilder({ store, explorer: new FakeExplorer(), engine: new ScriptedEngine(), now: () => NOW, newId: () => 'rep1' });
    const rep = await builder.createFromOpening({ name: 'Open', color: 'white', startSan: ['e4', 'e5', 'Nf3'], source: 'catalog' });
    const judge = new FakeJudge();
    const guides = new FakeGuides();
    const training = createTrainingService({
      store,
      ...(opts.judge === false ? {} : { judge }),
      ...(opts.guides === false ? {} : { guides }),
      now: () => NOW,
    });
    const card = cardId(rep.id, epdAfter(['e4', 'e5']));
    return { store, builder, rep, judge, guides, training, card };
  }

  it('a move the engine finds fine is playable: graded hard, not correct, with the verdict', async () => {
    const { store, judge, training, card } = await setupJudged();
    judge.loss('Nc3', 0.02);
    const out = await training.review(card, 'Nc3', { now: NOW });
    expect(out).toMatchObject({ correct: false, playable: true, grade: 'hard', expectedSan: 'Nf3' });
    expect(out.verdict).toMatchObject({ san: 'Nc3', winProbLoss: 0.02 });
    expect(judge.calls).toEqual([{ fen: fenAfter(['e4', 'e5']), san: 'Nc3' }]);
    expect(store.logs.at(-1)).toMatchObject({ cardId: card, grade: 'hard', correct: false, playedSan: 'Nc3', source: 'drill' });
    expect(logs.one('trainer.review').data).toMatchObject({ correct: false, playable: true, grade: 'hard', winProbLoss: 0.02 });
  });

  it('a move that loses at least an inaccuracy is graded again, still with the verdict', async () => {
    const { store, judge, training, card } = await setupJudged();
    judge.loss('Qh5', 0.05);
    const out = await training.review(card, 'Qh5', { now: NOW });
    expect(out).toMatchObject({ correct: false, grade: 'again' });
    expect(out).not.toHaveProperty('playable');
    expect(out.verdict).toMatchObject({ san: 'Qh5', winProbLoss: 0.05, label: 'inaccuracy' });
    expect(store.logs.at(-1)).toMatchObject({ grade: 'again', correct: false });
  });

  it('the repertoire move never calls the judge', async () => {
    const { judge, training, card } = await setupJudged();
    const out = await training.review(card, 'Nf3', { now: NOW });
    expect(out).toMatchObject({ correct: true, grade: 'good' });
    expect(out).not.toHaveProperty('verdict');
    expect(judge.calls).toHaveLength(0);
  });

  it('why comes from the guides, then falls back to the note', async () => {
    const { builder, guides, training, card, store, rep } = await setupJudged();
    guides.explainAt(['e4', 'e5'], 'Nf3', 'Attacks e5 and prepares castling.');
    expect((await training.review(card, 'Nf3', { now: NOW })).why).toBe('Attacks e5 and prepares castling.');
    expect(guides.calls.at(-1)).toEqual({ fromEpd: epdAfter(['e4', 'e5']), san: 'Nf3' });

    guides.whys.clear();
    const nf3 = [...store.edges.values()].find((e) => e.repertoireId === rep.id && e.san === 'Nf3')!;
    await builder.setNote(nf3.id, 'Develop with tempo.');
    expect((await training.review(card, 'Nc3', { now: NOW + MIN })).why).toBe('Develop with tempo.');
  });

  it('without guides the note is used; without either there is no why', async () => {
    const { builder, training, card, store, rep } = await setupJudged({ guides: false });
    expect(await training.review(card, 'Nf3', { now: NOW })).not.toHaveProperty('why');
    const nf3 = [...store.edges.values()].find((e) => e.repertoireId === rep.id && e.san === 'Nf3')!;
    await builder.setNote(nf3.id, 'Develop with tempo.');
    expect((await training.review(card, 'Nf3', { now: NOW + MIN })).why).toBe('Develop with tempo.');
  });

  it('counts the move as wrong when the engine fails or there is no judge', async () => {
    const a = await setupJudged();
    a.judge.failWith = new Error('engine crashed');
    expect(await a.training.review(a.card, 'Nc3', { now: NOW })).toMatchObject({ correct: false, grade: 'again' });
    expect(logs.one('trainer.judge_failed').level).toBe('warn');

    const b = await setupJudged({ judge: false });
    const out = await b.training.review(b.card, 'Nc3', { now: NOW });
    expect(out).toMatchObject({ correct: false, grade: 'again' });
    expect(out).not.toHaveProperty('verdict');
  });

  it('an illegal move is wrong without asking the engine', async () => {
    const { judge, training, card } = await setupJudged();
    expect(await training.review(card, 'Ke3', { now: NOW })).toMatchObject({ correct: false, grade: 'again' });
    expect(judge.calls).toHaveLength(0);
  });
});
