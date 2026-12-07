// @vitest-environment node
import type { Game } from '@/core/types';
import { GameAnalyzer } from '../analyzer';
import { classifyPhase } from '../phase';
import { StockfishEngine } from '../stockfishEngine';
import { createNodeTransport } from './nodeTransport';

const transport = createNodeTransport('lite-single');

const scholarsMate: Game = {
  id: 'fixture:scholar',
  site: 'lichess',
  siteGameId: 'scholar',
  url: '',
  username: 'me',
  playedAt: 0,
  timeClass: 'blitz',
  timeControl: '180+0',
  rated: false,
  playerColor: 'black',
  result: 'loss',
  opponentName: 'them',
  pgn: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0',
  sanMoves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'],
};

describe.skipIf(!transport)('Stockfish 19 lite-single in Node (integration)', () => {
  let engine: StockfishEngine;
  // The package can load yet the WASM still fail (e.g. unsupported runtime): skip, don't fail.
  let ready = false;

  beforeAll(async () => {
    engine = new StockfishEngine(transport!, 'stockfish-19-lite-single', { initTimeoutMs: 20_000 });
    ready = await engine.init().then(
      () => true,
      (err: unknown) => {
        console.warn('Skipping Stockfish integration tests:', err);
        return false;
      },
    );
  }, 30_000);
  afterAll(() => engine?.terminate());

  it('reports a mate-in-one from White’s point of view', async (ctx) => {
    if (!ready) ctx.skip();
    const ev = await engine.evaluate('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', {
      depth: 8,
    });
    expect(ev).toMatchObject({ mate: 1, bestMoveUci: 'h5f7' });
  }, 30_000);

  it("labels 3...Nf6?? in Scholar's mate a blunder", async (ctx) => {
    if (!ready) ctx.skip();
    const analyzer = new GameAnalyzer(engine, classifyPhase, { shallowDepth: 8, deepDepth: 8 });
    const analysis = await analyzer.analyzeGame(scholarsMate);
    const nf6 = analysis.moves!.find((m) => m.ply === 6)!;
    expect(nf6.label).toBe('blunder');
    expect(nf6.winProbAfter).toBe(0);
    expect(analysis.moves!.at(-1)!.label).toBe('best');
    expect(analysis.summary).toMatchObject({ firstMistakePly: 6, decisivePhase: 'opening' });
    expect(analysis.summary.counts.blunder).toBe(1);
  }, 60_000);
});
