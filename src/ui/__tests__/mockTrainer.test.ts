import { NEW_CARDS_PER_DAY, REPERTOIRE_COVERAGE } from '@/core/constants';
import type { BuildProgress } from '@/core/contracts';
import type { Game } from '@/core/types';
import { createMockServices } from '../mocks/mockServices';
import { findOpening } from '../mocks/openingCatalog';
import { START_EPD, epdOf, playTyped } from '../lib/openings';

const services = (over = {}) =>
  createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, seedRepertoires: false, ...over });

describe('trainer mocks', () => {
  it('searches the catalog families first, then shorter lines', async () => {
    const s = services();
    const hits = await s.catalog.search('caro');
    expect(hits[0]?.name).toBe('Caro-Kann Defense');
    expect(hits.map((h) => h.sanMoves.length)).toEqual([...hits.map((h) => h.sanMoves.length)].sort((a, b) => a - b));
    expect(await s.catalog.search('B12')).toHaveLength(1);
    const entry = findOpening('Caro-Kann Defense');
    expect(await s.catalog.byEpd(entry.epd)).toEqual(entry);
  });

  it('needs a token for the explorer and accepts lip_ tokens', async () => {
    const s = services();
    expect(s.explorer.hasToken()).toBe(false);
    await expect(s.explorer.query({ fen: findOpening('Caro-Kann Defense').epd + ' 0 2', rating: 1500 })).rejects.toThrow(/token/);
    expect(await s.explorer.testToken('wrong')).toBe(false);
    expect(await s.explorer.testToken('lip_abcdef123')).toBe(true);
    s.explorer.setToken('lip_abcdef123');
    const answer = await s.explorer.query({ fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', rating: 1500 });
    expect(answer.moves.length).toBeGreaterThan(1);
    expect(answer.moves.reduce((n, m) => n + m.games, 0)).toBe(answer.totalGames);
    expect(answer.moves[0]!.games).toBeGreaterThanOrEqual(answer.moves[1]!.games);
  });

  it('detects lines from the demo games with valid tree edges', async () => {
    const s = services();
    const lines = await s.discovery.detectFromGames('black');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.color).toBe('black');
      expect(line.games).toBeGreaterThanOrEqual(3);
      expect(line.edges[0]?.fromEpd).toBe(START_EPD);
      for (const e of line.edges) {
        expect(playTyped(e.fromFen, e.san)).toBeDefined();
        if (e.side === 'opponent') expect(e.share).toBeGreaterThan(0);
      }
    }
    expect(lines.some((l) => l.edges.some((e) => e.engineWarning))).toBe(true);
    const kinds = new Set((await s.discovery.suggestions()).map((x) => x.kind));
    expect(kinds).toEqual(new Set(['most_played', 'needs_work', 'starter']));
  });

  it('builds a repertoire to coverage, reports progress and keeps moves on cancel', async () => {
    const s = services({ explorerToken: 'lip_test1234' });
    const entry = findOpening('Caro-Kann Defense: Advance Variation');
    const rep = await s.builder.createFromOpening({ name: entry.name, color: 'black', startSan: entry.sanMoves, source: 'catalog' });
    expect(await s.repertoires.listCards({ repertoireId: rep.id })).toHaveLength(2); // ...c6 and ...d5

    const controller = new AbortController();
    const steps: BuildProgress[] = [];
    const cancelled = s.builder.extend(rep.id, {
      rating: 1500,
      signal: controller.signal,
      onProgress: (p) => {
        steps.push(p);
        if (p.done === 9) controller.abort();
      },
    });
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    const partial = await s.repertoires.listEdges(rep.id);
    expect(partial.length).toBeGreaterThan(entry.sanMoves.length);
    expect(steps.some((p) => /Choosing your move after 3\. e5/.test(p.step))).toBe(true);

    const result = await s.builder.extend(rep.id, { rating: 1500, maxMoves: 6 });
    expect(result.added).toBeGreaterThan(0);
    const edges = await s.repertoires.listEdges(rep.id);
    expect(Math.max(...edges.map((e) => e.ply))).toBeLessThanOrEqual(12);
    // At each opponent position built from the explorer, replies reach the coverage target.
    const byFrom = new Map<string, number>();
    for (const e of edges.filter((x) => x.side === 'opponent' && x.origin === 'explorer')) byFrom.set(e.fromEpd, (byFrom.get(e.fromEpd) ?? 0) + (e.share ?? 0));
    for (const covered of byFrom.values()) expect(covered).toBeGreaterThanOrEqual(REPERTOIRE_COVERAGE - 1e-9);
    // One card per user move, all with valid FSRS state.
    const cards = await s.repertoires.listCards({ repertoireId: rep.id });
    expect(cards).toHaveLength(edges.filter((e) => e.side === 'user').length);
    expect(cards.every((c) => c.fsrs.state === 0 && c.fsrs.reps === 0)).toBe(true);
  });

  it('edits moves: replacing a user move drops its subtree, removing prunes', async () => {
    const s = services();
    const rep = await s.builder.createFromOpening({ name: 'X', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6'], source: 'custom' });
    const afterNc6 = playTyped(playTyped(playTyped(playTyped('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e4')!.fen, 'e5')!.fen, 'Nf3')!.fen, 'Nc6')!.fen;
    await s.builder.setUserMove(rep.id, afterNc6, 'Bc4');
    const afterE4 = playTyped('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e4')!.fen;
    await s.builder.addOpponentMove(rep.id, afterE4, 'c5');
    expect((await s.repertoires.listEdges(rep.id)).map((e) => e.san).sort()).toEqual(['Bc4', 'Nc6', 'Nf3', 'c5', 'e4', 'e5']);

    const afterE5 = playTyped(afterE4, 'e5')!.fen;
    await s.builder.setUserMove(rep.id, afterE5, 'Nc3');
    expect((await s.repertoires.listEdges(rep.id)).map((e) => e.san).sort()).toEqual(['Nc3', 'c5', 'e4', 'e5']);

    const e5 = (await s.repertoires.listEdges(rep.id)).find((e) => e.san === 'e5')!;
    await s.builder.setNote(e5.id, '  The symmetrical answer. ');
    expect((await s.repertoires.listEdges(rep.id)).find((e) => e.id === e5.id)?.note).toBe('The symmetrical answer.');
    await s.builder.removeMove(e5.id);
    expect((await s.repertoires.listEdges(rep.id)).map((e) => e.san).sort()).toEqual(['c5', 'e4']);
    expect((await s.repertoires.listCards({ repertoireId: rep.id })).map((c) => c.expectedSan)).toEqual(['e4']);
  });

  it('grades reviews, caps new cards and puts missed-in-game cards first', async () => {
    const s = services({ explorerToken: 'lip_test1234' });
    const rep = await s.builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], source: 'catalog' });
    await s.builder.extend(rep.id, { rating: 1500, maxMoves: 8 });
    const now = Date.now() + 1000;
    const all = await s.repertoires.listCards({ repertoireId: rep.id });
    expect(all.length).toBeGreaterThan(NEW_CARDS_PER_DAY);
    const due = await s.training.dueCards({ now });
    expect(due).toHaveLength(NEW_CARDS_PER_DAY);
    expect(due[0]?.expectedSan).toBe('e4');

    // a3 is off-book: the mock engine calls it a mistake, so the card is failed.
    const wrong = await s.training.review(due[0]!.id, 'a3', { now });
    expect(wrong).toMatchObject({ correct: false, grade: 'again', expectedSan: 'e4' });
    expect(wrong.playable).toBeUndefined();
    expect(wrong.verdict).toMatchObject({ san: 'a3', bestSan: 'e4' });
    expect(wrong.verdict!.winProbLoss).toBeGreaterThanOrEqual(0.05);
    expect(wrong.why).toMatch(/center/);
    const hinted = await s.training.review(due[1]!.id, due[1]!.expectedSan, { now, usedHint: true });
    expect(hinted.grade).toBe('hard');
    const good = await s.training.review(due[2]!.id, `${due[2]!.expectedSan}+`, { now });
    expect(good).toMatchObject({ correct: true, grade: 'good' });
    expect(good.nextDue).toBeGreaterThan(now);
    expect(await s.repertoires.listReviewLogs()).toHaveLength(3);

    const summary = await s.training.summary({ now });
    expect(summary).toMatchObject({ learning: 2, review: 1, total: all.length });

    // A game that leaves the repertoire at White's 3rd move.
    const game = { id: 'g1', playerColor: 'white', playedAt: now - 1000, sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'] } as unknown as Game;
    const feedback = await s.training.applyGameFeedback(game);
    expect(feedback.deviations).toEqual([expect.objectContaining({ ply: 5, playedSan: 'Bb5', expectedSan: 'Bc4' })]);
    const first = (await s.training.dueCards({ now }))[0]!;
    expect(first.id).toBe(feedback.deviations[0]!.cardId);
    expect(first.missedInGameAt).toBe(game.playedAt);
    expect(epdOf(first.fromFen)).toBe(first.fromEpd);
  });
});
