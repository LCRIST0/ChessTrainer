import type { ExplorerResult } from '@/core/contracts';
import type { RepertoireEdge } from '@/core/types';
import { captureLogs } from '@/engine/__tests__/logCapture';
import {
  createRepertoireBuilder,
  EXPLORER_MIN_GAMES,
  MAX_EXPLORER_CALLS,
  pickExplorerCandidate,
  pickOpponentReplies,
} from '../builder';
import { cardId, edgesFromSanLine, epdFromFen, playMove } from '../tree';
import { epdAfter, fenAfter, FakeExplorer, MemoryRepertoireStore, ScriptedEngine } from './fakes';

const NOW = Date.UTC(2026, 11, 8, 12);
const ITALIAN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'];

function setup() {
  const store = new MemoryRepertoireStore();
  const explorer = new FakeExplorer();
  const engine = new ScriptedEngine();
  let n = 0;
  const builder = createRepertoireBuilder({ store, explorer, engine, now: () => NOW, newId: () => `rep${++n}` });
  return { store, explorer, engine, builder };
}

function edgesOf(store: MemoryRepertoireStore, repId: string): RepertoireEdge[] {
  return [...store.edges.values()].filter((e) => e.repertoireId === repId);
}

function edgeAfter(store: MemoryRepertoireStore, repId: string, line: string[], san: string): RepertoireEdge | undefined {
  const epd = epdAfter(line);
  return edgesOf(store, repId).find((e) => e.fromEpd === epd && e.san === san);
}

function result(moves: { uci: string; games: number }[], totalGames?: number): ExplorerResult {
  return {
    moves: moves.map((m) => ({ san: m.uci, uci: m.uci, white: m.games, draws: 0, black: 0, games: m.games })),
    totalGames: totalGames ?? moves.reduce((s, m) => s + m.games, 0),
    fromCache: false,
    fetchedAt: 0,
  };
}

/** Explorer answering every position with up to 10 legal moves, 100 games each. */
function floodExplorer(explorer: FakeExplorer) {
  explorer.query = async (q, signal) => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    explorer.queries.push(q);
    explorer.onQuery?.(q);
    const moves = ['a3', 'a6', 'b3', 'b6', 'c3', 'c6', 'd3', 'd6', 'e3', 'e6', 'g3', 'g6', 'h3', 'h6', 'Nf3', 'Nf6', 'Nc3', 'Nc6']
      .map((san) => playMove(q.fen, san))
      .filter((m) => m !== undefined)
      .slice(0, 10)
      .map((m) => ({ san: m.san, uci: m.uci, white: 40, draws: 20, black: 40, games: 100 }));
    return { moves, totalGames: moves.length * 100, fromCache: false, fetchedAt: 0 };
  };
}

describe('pickOpponentReplies', () => {
  it('adds the most played replies until they cover 80%', () => {
    const r = result([
      { uci: 'a', games: 500 },
      { uci: 'b', games: 300 },
      { uci: 'c', games: 150 },
      { uci: 'd', games: 50 },
    ]);
    expect(pickOpponentReplies(r, new Set(), 0.8).map((p) => [p.move.uci, p.share])).toEqual([
      ['a', 0.5],
      ['b', 0.3],
    ]);
  });

  it('skips replies under 1% even if coverage is not reached', () => {
    const r = result(
      [
        { uci: 'a', games: 780 },
        { uci: 'b', games: 15 },
        { uci: 'c', games: 5 },
        { uci: 'd', games: 5 },
      ],
      1000,
    );
    expect(pickOpponentReplies(r, new Set(), 0.8).map((p) => p.move.uci)).toEqual(['a', 'b']);
  });

  it('adds nothing when the explorer has fewer than 20 games', () => {
    expect(pickOpponentReplies(result([{ uci: 'a', games: EXPLORER_MIN_GAMES - 1 }]), new Set(), 0.8)).toEqual([]);
    expect(pickOpponentReplies(result([{ uci: 'a', games: EXPLORER_MIN_GAMES }]), new Set(), 0.8)).toHaveLength(1);
  });

  it('counts replies already in the tree toward coverage', () => {
    const r = result([
      { uci: 'a', games: 500 },
      { uci: 'b', games: 300 },
      { uci: 'c', games: 200 },
    ]);
    expect(pickOpponentReplies(r, new Set(['a']), 0.8).map((p) => p.move.uci)).toEqual(['b']);
    expect(pickOpponentReplies(r, new Set(['a', 'b']), 0.8)).toEqual([]);
  });
});

describe('pickExplorerCandidate', () => {
  it('picks the most played move scoring at least the position average for the user', () => {
    const r: ExplorerResult = {
      moves: [
        { san: 'Nf3', uci: 'g1f3', white: 300, draws: 100, black: 400, games: 800 }, // .4375 for White
        { san: 'Nc3', uci: 'b1c3', white: 60, draws: 20, black: 20, games: 100 }, // .70
        { san: 'Qh5', uci: 'd1h5', white: 30, draws: 0, black: 70, games: 100 }, // .30
      ],
      totalGames: 1000,
      fromCache: false,
      fetchedAt: 0,
    };
    expect(pickExplorerCandidate(r, 'white')?.san).toBe('Nc3');
    // For Black the same numbers favor Nf3 (most played and above Black's average).
    expect(pickExplorerCandidate(r, 'black')?.san).toBe('Nf3');
    expect(pickExplorerCandidate({ ...r, moves: [] }, 'white')).toBeUndefined();
  });
});

describe('createFromOpening', () => {
  const logs = captureLogs();

  it('stores the repertoire, start edges on both sides and cards for user moves', async () => {
    const { store, builder } = setup();
    const rep = await builder.createFromOpening({ name: 'Italian Game', color: 'white', startSan: ITALIAN, source: 'catalog' });
    expect(rep).toMatchObject({ id: 'rep1', name: 'Italian Game', color: 'white', startSan: ITALIAN, source: 'catalog', createdAt: NOW });
    expect(store.reps.get('rep1')).toEqual(rep);

    const edges = edgesOf(store, rep.id).sort((a, b) => a.ply - b.ply);
    expect(edges.map((e) => [e.san, e.side, e.origin, e.ply])).toEqual([
      ['e4', 'user', 'catalog', 1],
      ['e5', 'opponent', 'catalog', 2],
      ['Nf3', 'user', 'catalog', 3],
      ['Nc6', 'opponent', 'catalog', 4],
      ['Bc4', 'user', 'catalog', 5],
    ]);
    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards.map((c) => c.expectedSan).sort()).toEqual(['Bc4', 'Nf3', 'e4']);
    expect(logs.one('trainer.repertoire_created').data).toMatchObject({ repertoireId: 'rep1', edges: 5, cards: 3 });
  });

  it('works for Black: the first move is the opponent prompt', async () => {
    const { store, builder } = setup();
    const rep = await builder.createFromOpening({ name: 'Caro-Kann', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
    const edges = edgesOf(store, rep.id).sort((a, b) => a.ply - b.ply);
    expect(edges.map((e) => e.side)).toEqual(['opponent', 'user']);
    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ expectedSan: 'c6', lineSan: ['e4'], fromEpd: epdAfter(['e4']) });
  });

  it('rejects an illegal line before saving anything', async () => {
    const { store, builder } = setup();
    await expect(builder.createFromOpening({ name: 'x', color: 'white', startSan: ['e4', 'e4'], source: 'custom' })).rejects.toThrow(
      /not legal/,
    );
    expect(store.reps.size).toBe(0);
  });
});

describe('createFromDetected', () => {
  const logs = captureLogs();

  function detected(color: 'white' | 'black', lines: string[][], patch: (e: RepertoireEdge) => Partial<RepertoireEdge> = () => ({})) {
    const byId = new Map<string, RepertoireEdge>();
    for (const l of lines) for (const e of edgesFromSanLine('tmp', color, l, 'games')) if (!byId.has(e.id)) byId.set(e.id, e);
    return {
      color,
      family: 'Test',
      name: 'Test line',
      games: 12,
      results: { games: 12, wins: 6, draws: 0, losses: 6, score: 0.5 },
      edges: [...byId.values()].map(({ id: _id, repertoireId: _r, ...e }) => ({ ...e, ...patch({ ...e, id: _id, repertoireId: _r }) })),
    };
  }

  it('keeps origin and share and creates cards when nothing is flagged', async () => {
    const { store, builder } = setup();
    const line = detected('black', [['e4', 'e5', 'Nf3', 'd6']], (e) => (e.ply === 1 ? { share: 0.9 } : {}));
    const rep = await builder.createFromDetected(line);
    expect(rep).toMatchObject({ name: 'Test line', color: 'black', source: 'detected', startSan: [] });
    const edges = edgesOf(store, rep.id);
    expect(edges).toHaveLength(4);
    expect(edges.every((e) => e.id.startsWith(`${rep.id}:`) && e.repertoireId === rep.id && e.origin === 'games')).toBe(true);
    expect(edgeAfter(store, rep.id, [], 'e4')?.share).toBe(0.9);
    expect((await store.listCards({ repertoireId: rep.id })).map((c) => c.expectedSan).sort()).toEqual(['d6', 'e5']);
    expect(logs.entries('trainer.flagged_replaced')).toHaveLength(0);
  });

  it('replaces a flagged user move with the engine move and drops the subtree below it', async () => {
    const { store, builder } = setup();
    const line = detected(
      'black',
      [
        ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4', 'Nf6'],
        ['e4', 'e5', 'Bc4', 'Nf6'],
      ],
      (e) => (e.san === 'd6' ? { engineWarning: { winProbLoss: 0.06, betterSan: 'Nc6' }, note: 'my habit' } : {}),
    );
    const rep = await builder.createFromDetected(line);
    const edges = edgesOf(store, rep.id);
    expect(edges.map((e) => e.san).sort()).toEqual(['Bc4', 'Nc6', 'Nf3', 'Nf6', 'e4', 'e5']);

    const nc6 = edgeAfter(store, rep.id, ['e4', 'e5', 'Nf3'], 'Nc6')!;
    expect(nc6).toMatchObject({ origin: 'engine', side: 'user', ply: 4, replacedFrom: { san: 'd6', winProbLoss: 0.06 } });
    expect(nc6.engineWarning).toBeUndefined();
    expect(nc6.note).toBeUndefined();
    // The other branch is untouched.
    expect(edgeAfter(store, rep.id, ['e4', 'e5', 'Bc4'], 'Nf6')).toMatchObject({ origin: 'games' });
    expect(edges.filter((e) => e.replacedFrom)).toHaveLength(1);

    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards.map((c) => c.expectedSan).sort()).toEqual(['Nc6', 'Nf6', 'e5']);
    expect(cards.find((c) => c.id === cardId(rep.id, epdAfter(['e4', 'e5', 'Nf3'])))?.expectedUci).toBe('b8c6');
    expect(logs.one('trainer.flagged_replaced').data).toEqual({ repertoireId: rep.id, count: 1 });
  });

  it('a flag inside a dropped subtree is gone with it', async () => {
    const { store, builder } = setup();
    const line = detected('white', [['e4', 'e5', 'f4', 'exf4', 'Bc4']], (e) =>
      e.san === 'f4' ? { engineWarning: { winProbLoss: 0.07, betterSan: 'Nf3' } } : e.san === 'Bc4' ? { engineWarning: { winProbLoss: 0.08, betterSan: 'Nf3' } } : {},
    );
    const rep = await builder.createFromDetected(line);
    expect(edgesOf(store, rep.id).map((e) => e.san).sort()).toEqual(['Nf3', 'e4', 'e5']);
    expect(logs.one('trainer.flagged_replaced').data).toMatchObject({ count: 1 });
  });

  it('keeps a flagged move whose suggested replacement is not legal', async () => {
    const { store, builder } = setup();
    const line = detected('black', [['e4', 'e5', 'Nf3', 'd6']], (e) =>
      e.san === 'd6' ? { engineWarning: { winProbLoss: 0.06, betterSan: 'Qxh2' } } : {},
    );
    const rep = await builder.createFromDetected(line);
    expect(edgeAfter(store, rep.id, ['e4', 'e5', 'Nf3'], 'd6')?.engineWarning).toBeDefined();
    expect(logs.one('trainer.flagged_kept').level).toBe('warn');
  });
});

describe('extend', () => {
  const logs = captureLogs();

  it('adds opponent replies until 80% coverage, below the start position only', async () => {
    const { store, explorer, builder } = setup();
    const rep = await builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ITALIAN, source: 'catalog' });
    explorer.set(['e4'], [{ san: 'c5', games: 900 }, { san: 'e5', games: 100 }]);
    explorer.set(ITALIAN, [
      { san: 'Bc5', games: 500 },
      { san: 'Nf6', games: 300 },
      { san: 'd6', games: 100 },
      { san: 'Be7', games: 95 },
      { san: 'a6', games: 5 },
    ]);

    const steps: string[] = [];
    const out = await builder.extend(rep.id, { rating: 1500, timeClass: 'blitz', maxMoves: 3, onProgress: (p) => steps.push(p.step) });

    expect(out).toEqual({ added: 2, explorerCalls: 1 });
    expect(edgeAfter(store, rep.id, ITALIAN, 'Bc5')).toMatchObject({ side: 'opponent', origin: 'explorer', share: 0.5, ply: 6 });
    expect(edgeAfter(store, rep.id, ITALIAN, 'Nf6')).toMatchObject({ share: 0.3 });
    expect(edgeAfter(store, rep.id, ITALIAN, 'd6')).toBeUndefined();
    // 1...c5 is not added to an Italian Game repertoire.
    expect(edgeAfter(store, rep.id, ['e4'], 'c5')).toBeUndefined();
    expect(explorer.queries[0]).toEqual({ fen: fenAfter(ITALIAN), rating: 1500, timeClass: 'blitz' });
    expect(steps).toContain('Asking the explorer about 3. Bc4');
    expect(steps.at(-1)).toBe('Added 2 moves');
    expect(logs.one('trainer.extend_done').data).toMatchObject({ repertoireId: rep.id, added: 2, explorerCalls: 1 });
    expect(typeof logs.one('trainer.extend_done').data?.ms).toBe('number');
  });

  it('stops adding replies where the explorer has fewer than 20 games', async () => {
    const { store, explorer, builder } = setup();
    const rep = await builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ITALIAN, source: 'catalog' });
    explorer.set(ITALIAN, [{ san: 'Bc5', games: 12 }, { san: 'Nf6', games: 7 }]);
    const out = await builder.extend(rep.id, { rating: 1500, maxMoves: 3 });
    expect(out).toEqual({ added: 0, explorerCalls: 1 });
    expect(edgesOf(store, rep.id)).toHaveLength(5);
  });

  it('chooses user moves from the explorer, checked by the engine, and falls back to the engine move', async () => {
    const { store, explorer, engine, builder } = setup();
    const rep = await builder.createFromOpening({ name: '1.e4', color: 'white', startSan: ['e4'], source: 'catalog' });
    explorer.set(['e4'], [{ san: 'e5', games: 600 }, { san: 'c5', games: 400 }]);
    // After 1...e5: Nf3 is most played and above average; the engine agrees (it is its best move).
    explorer.set(['e4', 'e5'], [
      { san: 'Nf3', games: 800, white: 360, draws: 160, black: 280 },
      { san: 'Qh5', games: 200, white: 40, draws: 20, black: 140 },
    ]);
    engine.set(['e4', 'e5'], { cp: 30, best: 'Nf3' });
    // After 1...c5: Qh5 is the only move above average, but the engine says it loses.
    explorer.set(['e4', 'c5'], [
      { san: 'Nf3', games: 700, white: 280, draws: 70, black: 350 },
      { san: 'Qh5', games: 300, white: 180, draws: 30, black: 90 },
    ]);
    engine.set(['e4', 'c5'], { cp: 30, best: 'Nf3' });
    engine.set(['e4', 'c5', 'Qh5'], { cp: -120 });

    const out = await builder.extend(rep.id, { rating: 1200, maxMoves: 2 });

    expect(edgeAfter(store, rep.id, ['e4', 'e5'], 'Nf3')).toMatchObject({ side: 'user', origin: 'explorer', ply: 3 });
    expect(edgeAfter(store, rep.id, ['e4', 'c5'], 'Qh5')).toBeUndefined();
    expect(edgeAfter(store, rep.id, ['e4', 'c5'], 'Nf3')).toMatchObject({ side: 'user', origin: 'engine', ply: 3 });
    expect(engine.calls.every((c) => c.depth === 14)).toBe(true);
    expect(engine.inits).toBe(1);
    // e5, c5, two user moves; then the replies to 2.Nf3 are queried (empty) at ply 4.
    expect(out.added).toBe(4);
    expect(out.explorerCalls).toBe(5);

    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards.find((c) => c.fromEpd === epdAfter(['e4', 'c5']))).toMatchObject({ expectedSan: 'Nf3', lineSan: ['e4', 'c5'] });
    expect(cards).toHaveLength(3);
  });

  it('accepts an explorer candidate that is not the engine best when the loss is small', async () => {
    const { store, explorer, engine, builder } = setup();
    const rep = await builder.createFromOpening({ name: '1.e4 c5', color: 'white', startSan: ['e4', 'c5'], source: 'catalog' });
    explorer.set(['e4', 'c5'], [{ san: 'Nc3', games: 100 }]);
    engine.set(['e4', 'c5'], { cp: 30, best: 'Nf3' });
    engine.set(['e4', 'c5', 'Nc3'], { cp: 15 });
    await builder.extend(rep.id, { rating: 1200, maxMoves: 2 });
    expect(edgeAfter(store, rep.id, ['e4', 'c5'], 'Nc3')).toMatchObject({ origin: 'explorer' });
  });

  it('respects maxMoves', async () => {
    const { store, explorer, builder } = setup();
    floodExplorer(explorer);
    const rep = await builder.createFromOpening({ name: 'Anything', color: 'white', startSan: [], source: 'custom' });
    await builder.extend(rep.id, { rating: 1500, maxMoves: 2 });
    const edges = edgesOf(store, rep.id);
    expect(edges.length).toBeGreaterThan(0);
    expect(Math.max(...edges.map((e) => e.ply))).toBe(4);
    expect(edges.filter((e) => e.side === 'user' && e.ply === 1)).toHaveLength(1);
  });

  it('never overwrites existing moves or asks about positions that already have a user move', async () => {
    const { store, explorer, builder } = setup();
    const rep = await builder.createFromOpening({ name: '1.e4', color: 'white', startSan: ['e4'], source: 'catalog' });
    await builder.addOpponentMove(rep.id, fenAfter(['e4']), 'e5');
    await builder.setUserMove(rep.id, fenAfter(['e4', 'e5']), 'Bc4');
    const e5 = edgeAfter(store, rep.id, ['e4'], 'e5')!;
    await builder.setNote(e5.id, 'Symmetrical');
    explorer.set(['e4'], [{ san: 'e5', games: 500 }, { san: 'c5', games: 500 }]);
    explorer.set(['e4', 'e5'], [{ san: 'Nf3', games: 1000 }]);

    await builder.extend(rep.id, { rating: 1500, maxMoves: 2 });

    expect(edgeAfter(store, rep.id, ['e4'], 'e5')).toMatchObject({ origin: 'manual', note: 'Symmetrical' });
    expect(edgeAfter(store, rep.id, ['e4', 'e5'], 'Nf3')).toBeUndefined();
    expect(edgeAfter(store, rep.id, ['e4', 'e5'], 'Bc4')).toMatchObject({ origin: 'manual' });
    expect(edgeAfter(store, rep.id, ['e4'], 'c5')).toMatchObject({ origin: 'explorer', share: 0.5 });
    expect(explorer.queries.map((q) => epdFromFen(q.fen))).not.toContain(epdAfter(['e4', 'e5']));
  });

  it('skips the explorer where existing shares already cover enough games', async () => {
    const { store, explorer, builder } = setup();
    const rep = await builder.createFromOpening({ name: '1.e4', color: 'white', startSan: ['e4'], source: 'catalog' });
    const e4 = edgeAfter(store, rep.id, [], 'e4')!;
    const replies = edgesFromSanLine(rep.id, 'white', ['e4', 'e5'], 'explorer').slice(1);
    await store.putEdges([{ ...replies[0]!, share: 0.85 }]);
    await builder.extend(rep.id, { rating: 1500, maxMoves: 1 });
    expect(explorer.queries).toHaveLength(0);
    expect(edgeAfter(store, rep.id, [], 'e4')).toEqual(e4);
  });

  it(`stops after ${MAX_EXPLORER_CALLS} explorer calls, logs it and keeps the moves`, async () => {
    const { store, explorer, builder } = setup();
    floodExplorer(explorer);
    const rep = await builder.createFromOpening({ name: 'Big', color: 'white', startSan: [], source: 'custom' });
    const out = await builder.extend(rep.id, { rating: 1500 });
    expect(out.explorerCalls).toBe(MAX_EXPLORER_CALLS);
    expect(explorer.queries).toHaveLength(MAX_EXPLORER_CALLS);
    expect(edgesOf(store, rep.id).length).toBe(out.added);
    expect(logs.one('trainer.explorer_limit').level).toBe('warn');
    expect(logs.one('trainer.extend_done').data).toMatchObject({ explorerCalls: MAX_EXPLORER_CALLS });
    expect((await store.listCards({ repertoireId: rep.id })).length).toBeGreaterThan(1);
  });

  it('stops when aborted and keeps what was added', async () => {
    const { store, explorer, builder } = setup();
    floodExplorer(explorer);
    const rep = await builder.createFromOpening({ name: 'Big', color: 'white', startSan: [], source: 'custom' });
    const ac = new AbortController();
    explorer.onQuery = () => {
      if (explorer.queries.length === 2) ac.abort();
    };
    await expect(builder.extend(rep.id, { rating: 1500, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(explorer.queries).toHaveLength(2);
    expect(edgesOf(store, rep.id).length).toBeGreaterThan(0);
    expect(logs.entries('trainer.extend_failed')).toHaveLength(0);
    expect(logs.entries('trainer.extend_aborted')).toHaveLength(1);
  });

  it('logs and rethrows explorer failures', async () => {
    const { explorer, builder } = setup();
    const rep = await builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ITALIAN, source: 'catalog' });
    explorer.failWith = new Error('Lichess token rejected');
    await expect(builder.extend(rep.id, { rating: 1500 })).rejects.toThrow('Lichess token rejected');
    const entry = logs.one('trainer.extend_failed');
    expect(entry.level).toBe('error');
    expect(entry.error?.message).toBe('Lichess token rejected');
  });
});

describe('editing moves', () => {
  captureLogs();

  async function italian() {
    const ctx = setup();
    const rep = await ctx.builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ITALIAN, source: 'catalog' });
    await ctx.builder.addOpponentMove(rep.id, fenAfter(ITALIAN), 'Bc5');
    await ctx.builder.setUserMove(rep.id, fenAfter([...ITALIAN, 'Bc5']), 'c3');
    return { ...ctx, rep };
  }

  it('setUserMove replaces the move, removes its subtree and resets the card', async () => {
    const { store, builder, rep } = await italian();
    const before = await store.listCards({ repertoireId: rep.id });
    expect(before).toHaveLength(4);
    await builder.setUserMove(rep.id, fenAfter(['e4', 'e5']), 'Bc4');

    const sans = edgesOf(store, rep.id).map((e) => e.san).sort();
    expect(sans).toEqual(['Bc4', 'e4', 'e5'].sort());
    expect(edgeAfter(store, rep.id, ['e4', 'e5'], 'Bc4')).toMatchObject({ origin: 'manual', side: 'user', ply: 3 });
    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards.map((c) => c.expectedSan).sort()).toEqual(['Bc4', 'e4']);
  });

  it('setUserMove rejects opponent positions, illegal moves and positions outside the tree', async () => {
    const { builder, rep } = await italian();
    await expect(builder.setUserMove(rep.id, fenAfter(['e4']), 'e5')).rejects.toThrow(/opponent/);
    await expect(builder.setUserMove(rep.id, fenAfter(['e4', 'e5']), 'Ke3')).rejects.toThrow(/not a legal move/);
    await expect(builder.setUserMove(rep.id, fenAfter(['d4', 'd5']), 'c4')).rejects.toThrow(/not part of this repertoire/);
  });

  it('addOpponentMove adds a prompt and clears a matching uncovered reply', async () => {
    const { store, builder, rep } = await italian();
    const epd = epdAfter(ITALIAN);
    await store.putUncovered([
      { id: `${rep.id}:${epd}:Nf6`, repertoireId: rep.id, fromEpd: epd, fromFen: fenAfter(ITALIAN), san: 'Nf6', ply: 6, gameId: 'g', seenAt: NOW, count: 2 },
    ]);
    await builder.addOpponentMove(rep.id, fenAfter(ITALIAN), 'Nf6');
    expect(edgeAfter(store, rep.id, ITALIAN, 'Nf6')).toMatchObject({ side: 'opponent', origin: 'manual' });
    expect(await store.listUncovered(rep.id)).toEqual([]);
    await expect(builder.addOpponentMove(rep.id, fenAfter([...ITALIAN, 'Nf6']), 'd4')).rejects.toThrow(/your turn/);
  });

  it('removeMove drops the move, its subtree and their cards', async () => {
    const { store, builder, rep } = await italian();
    const bc5 = edgeAfter(store, rep.id, ITALIAN, 'Bc5')!;
    await builder.removeMove(bc5.id);
    expect(edgeAfter(store, rep.id, ITALIAN, 'Bc5')).toBeUndefined();
    expect(edgeAfter(store, rep.id, [...ITALIAN, 'Bc5'], 'c3')).toBeUndefined();
    const cards = await store.listCards({ repertoireId: rep.id });
    expect(cards.some((c) => c.id === cardId(rep.id, epdAfter([...ITALIAN, 'Bc5'])))).toBe(false);
    expect(cards).toHaveLength(3);
    await expect(builder.removeMove(bc5.id)).rejects.toThrow(/no longer/);
  });

  it('removing a move keeps positions reachable by transposition', async () => {
    const { store, builder } = setup();
    const rep = await builder.createFromOpening({ name: '1.e4', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], source: 'catalog' });
    await builder.addOpponentMove(rep.id, fenAfter(['e4']), 'Nc6');
    await builder.setUserMove(rep.id, fenAfter(['e4', 'Nc6']), 'Nf3');
    await builder.addOpponentMove(rep.id, fenAfter(['e4', 'Nc6', 'Nf3']), 'e5');
    const nf3 = edgeAfter(store, rep.id, ['e4', 'e5'], 'Nf3')!;
    await builder.removeMove(nf3.id);
    // 3.Bc4 hangs off the position also reached by 1...Nc6 2.Nf3 e5.
    expect(edgeAfter(store, rep.id, ['e4', 'e5', 'Nf3', 'Nc6'], 'Bc4')).toBeDefined();
    expect(edgeAfter(store, rep.id, ['e4', 'e5', 'Nf3'], 'Nc6')).toBeUndefined();
    const x = (await store.listCards({ repertoireId: rep.id })).find((c) => c.fromEpd === epdAfter(['e4', 'Nc6', 'Nf3', 'e5']));
    expect(x?.lineSan).toEqual(['e4', 'Nc6', 'Nf3', 'e5']);
  });

  it('setNote sets and clears a note', async () => {
    const { store, builder, rep } = await italian();
    const e4 = edgeAfter(store, rep.id, [], 'e4')!;
    await builder.setNote(e4.id, '  Controls the center ');
    expect(store.edges.get(e4.id)?.note).toBe('Controls the center');
    await builder.setNote(e4.id, null);
    expect(store.edges.get(e4.id)).not.toHaveProperty('note');
  });

  it('extend refuses a repertoire whose start moves were removed', async () => {
    const { store, builder, rep } = await italian();
    await builder.removeMove(edgeAfter(store, rep.id, [], 'e4')!.id);
    expect(edgesOf(store, rep.id)).toHaveLength(0);
    expect(await store.listCards({ repertoireId: rep.id })).toHaveLength(0);
    await expect(builder.extend(rep.id, { rating: 1500 })).rejects.toThrow(/start moves/);
  });
});
