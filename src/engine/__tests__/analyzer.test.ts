import { DEEP_DEPTH, SHALLOW_DEPTH } from '@/core/constants';
import type { Engine, EvaluateOptions, PhaseClassifier } from '@/core/contracts';
import type { Game, PositionEval } from '@/core/types';
import { abortError, isAbortError } from '../abort';
import { GameAnalyzer, ReplayError, replayGame } from '../analyzer';
import { moveAccuracy } from '../accuracy';
import { classifyPhase } from '../phase';
import { rebuildSummary, summarize } from '../summary';
import { captureLogs } from './logCapture';

/** Scholar's mate: 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6?? 4.Qxf7#. */
const SCHOLAR = ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'];

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: 'lichess:abc',
    site: 'lichess',
    siteGameId: 'abc',
    url: 'https://lichess.org/abc',
    username: 'me',
    playedAt: 0,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'black',
    result: 'loss',
    opponentName: 'them',
    pgn: '',
    sanMoves: SCHOLAR,
    ...overrides,
  };
}

type Scripted = Omit<PositionEval, 'fen' | 'depth'>;

/** Deterministic engine: evals scripted per position index and depth; records every call. */
class ScriptedEngine implements Engine {
  readonly id = 'scripted';
  calls: { index: number; depth: number }[] = [];
  private readonly indexOf = new Map<string, number>();

  constructor(
    fens: string[],
    private readonly shallow: Record<number, Scripted>,
    private readonly deep: Record<number, Scripted> = {},
    private readonly onCall?: (n: number) => void,
  ) {
    fens.forEach((f, i) => this.indexOf.set(f, i));
  }
  async init() {}
  terminate() {}
  async evaluate(fen: string, { depth, signal }: EvaluateOptions): Promise<PositionEval> {
    if (signal?.aborted) throw abortError();
    const index = this.indexOf.get(fen);
    if (index === undefined) throw new Error(`unexpected fen ${fen}`);
    this.calls.push({ index, depth });
    this.onCall?.(this.calls.length);
    const script = depth === DEEP_DEPTH ? (this.deep[index] ?? this.shallow[index]) : this.shallow[index];
    if (!script) throw new Error(`no script for ${index}@${depth}`);
    return { fen, depth, ...script };
  }
}

const fens = replayGame(makeGame()).fens;

// Index i = position after ply i. Ply 3 (Bc4) looks like an error shallowly but is fine deep;
// ply 6 (Nf6??) allows mate in one.
const SHALLOW: Record<number, Scripted> = {
  0: { cp: 20, bestMoveUci: 'e2e4' },
  1: { cp: 30, bestMoveUci: 'e7e5' },
  2: { cp: 25, bestMoveUci: 'g1f3' },
  3: { cp: -40, bestMoveUci: 'g8f6' },
  4: { cp: -30, bestMoveUci: 'd2d3' },
  5: { cp: 0, bestMoveUci: 'g7g6' },
  6: { mate: 1, bestMoveUci: 'h5f7' },
};
const DEEP: Record<number, Scripted> = {
  2: { cp: 25, bestMoveUci: 'g1f3' },
  3: { cp: 20, bestMoveUci: 'g8f6' },
  5: { cp: -10, bestMoveUci: 'g7g6' },
  6: { mate: 1, bestMoveUci: 'h5f7' },
};

describe('replayGame', () => {
  it('produces N+1 FENs, UCI moves and terminal evals', () => {
    const r = replayGame(makeGame());
    expect(r.fens).toHaveLength(8);
    expect(r.ucis).toEqual(['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7']);
    expect([...r.terminal.keys()]).toEqual([7]);
    expect(r.terminal.get(7)).toMatchObject({ mate: 0, depth: 0 });
  });

  it('marks stalemate as a draw', () => {
    // From a set-up position: 1.Qb6 stalemates the black king on a8.
    const pgn = '[FEN "k7/8/2Q5/8/8/8/8/K7 w - - 0 1"]\n\n1. Qb6 *';
    const r = replayGame({ pgn, sanMoves: ['Qb6'] });
    expect(r.terminal.get(1)).toMatchObject({ cp: 0, depth: 0 });
  });

  it('reports illegal moves as a player would write them, with the game id', () => {
    expect(() => replayGame({ id: 'lichess:abc', pgn: '', sanMoves: ['e4', 'e4'] })).toThrow(
      'Illegal move 1... e4 in game lichess:abc',
    );
    expect(() => replayGame({ pgn: '', sanMoves: ['e4', 'e5', 'Ke3'] })).toThrow(/^Illegal move 2\. Ke3$/);
  });

  it('carries the ply and the position before the illegal move', () => {
    const err = (() => {
      try {
        replayGame({ pgn: '', sanMoves: ['e4', 'e5', 'Ke3'] });
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ReplayError);
    expect(err).toMatchObject({ name: 'ReplayError', ply: 3, fen: fens[2] });
  });

  it('rejects Chess960 from the Variant tag', () => {
    const pgn = '[Variant "Chess960"]\n[FEN "bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNRKR w HFhf - 2 9"]\n\n*';
    expect(() => replayGame({ id: 'lichess:960', pgn, sanMoves: [] })).toThrow(
      'Chess960 games are not supported in game lichess:960',
    );
  });

  it('flags a rejected castle as a likely Chess960 game', () => {
    expect(() => replayGame({ id: 'chesscom:1', pgn: '', sanMoves: ['O-O'] })).toThrow(
      /^Illegal castling 1\. O-O in game chesscom:1; .*Chess960 games are not supported$/,
    );
  });

  it('rejects other variants by name', () => {
    expect(() => replayGame({ pgn: '[Variant "Atomic"]\n\n*', sanMoves: [] })).toThrow('Atomic games are not supported');
    expect(() => replayGame({ pgn: '[Variant "Standard"]\n\n*', sanMoves: ['e4'] })).not.toThrow();
  });
});

describe('GameAnalyzer', () => {
  it('evaluates every position shallow, then re-checks only the player’s swings deep', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP);
    const progress: [number, number][] = [];
    const analyzer = new GameAnalyzer(engine, classifyPhase, { now: () => 1234 });
    // makeGame() plays Black: only Black's swing (Nf6, ply 6) gets the deep pass.
    const analysis = await analyzer.analyzeGame(makeGame(), { onPly: (d, t) => progress.push([d, t]) });

    // Pass 1: the 7 non-terminal positions (the mate is never sent to the engine).
    expect(engine.calls.filter((c) => c.depth === SHALLOW_DEPTH).map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // Pass 2: both sides of Nf6 (ply 6) only; White's Bc4 swing is not re-checked.
    expect(engine.calls.filter((c) => c.depth === DEEP_DEPTH).map((c) => c.index)).toEqual([5, 6]);

    expect(progress.slice(0, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((d) => [d, 8]));
    expect(progress.slice(8)).toEqual([9, 10].map((d) => [d, 10]));

    expect(analysis).toMatchObject({ gameId: 'lichess:abc', engine: 'scripted', analyzedAt: 1234 });
    const moves = analysis.moves!;
    expect(moves).toHaveLength(7);
    expect(moves.map((m) => m.color)).toEqual(['white', 'black', 'white', 'black', 'white', 'black', 'white']);
    expect(moves.filter((m) => m.color === 'black').map((m) => m.label)).toEqual(['best', 'good', 'blunder']);

    const nf6 = moves[5]!;
    expect(nf6).toMatchObject({ ply: 6, san: 'Nf6', uci: 'g8f6', phase: 'opening', winProbAfter: 0 });
    expect(nf6.before.depth).toBe(DEEP_DEPTH);
    expect(nf6.winProbBefore).toBeGreaterThan(0.5);
    expect(nf6.winProbLoss).toBeCloseTo(nf6.winProbBefore, 12);

    const mate = moves[6]!;
    expect(mate.after).toMatchObject({ mate: 0, depth: 0 });
    expect(mate.winProbAfter).toBe(1);
    expect(mate.winProbLoss).toBe(0);
  });

  it('as White, re-checks White’s swing and judges it on the deep evals', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP);
    const analysis = await new GameAnalyzer(engine).analyzeGame(makeGame({ playerColor: 'white', result: 'win' }));
    expect(engine.calls.filter((c) => c.depth === DEEP_DEPTH).map((c) => c.index)).toEqual([2, 3]);
    const bc4 = analysis.moves![2]!;
    expect(bc4.before.depth).toBe(DEEP_DEPTH);
    expect(bc4.after).toMatchObject({ cp: 20, depth: DEEP_DEPTH });
    expect(bc4.winProbLoss).toBeLessThan(0.05);
    expect(bc4.label).toBe('good');
  });

  it('treats moves up to openingPly as theory: no deep pass, never a mistake', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP);
    const analysis = await new GameAnalyzer(engine).analyzeGame(makeGame({ openingPly: 6 }));
    expect(engine.calls.filter((c) => c.depth === DEEP_DEPTH)).toEqual([]);
    const nf6 = analysis.moves![5]!;
    expect(nf6.winProbLoss).toBe(0);
    expect(['best', 'good']).toContain(nf6.label);
    expect(analysis.summary.firstMistakePly).toBeUndefined();
  });

  it('summarizes the app user’s moves only', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP);
    const analysis = await new GameAnalyzer(engine).analyzeGame(makeGame());
    const blackMoves = analysis.moves!.filter((m) => m.color === 'black');
    const expectedAccuracy =
      blackMoves.reduce((s, m) => s + moveAccuracy(m.winProbBefore, m.winProbBefore - m.winProbLoss), 0) / blackMoves.length;

    expect(analysis.summary).toEqual({
      gameId: 'lichess:abc',
      accuracy: expectedAccuracy,
      counts: { best: 1, good: 1, inaccuracy: 0, mistake: 0, blunder: 1 },
      firstMistakePly: 6,
      firstMistakePhase: 'opening',
      decisivePhase: 'opening',
      // No openingPly: every black move counts, and all three are in the opening.
      phaseAccuracy: { opening: expectedAccuracy },
      phaseMoves: { opening: 3 },
      theoryPly: 0,
    });
    expect(analysis.summary.accuracy).toBeLessThan(75);

    const asWhite = await new GameAnalyzer(new ScriptedEngine(fens, SHALLOW, DEEP)).analyzeGame(
      makeGame({ playerColor: 'white', result: 'win' }),
    );
    expect(asWhite.summary.counts).toEqual({ best: 2, good: 2, inaccuracy: 0, mistake: 0, blunder: 0 });
    expect(asWhite.summary.firstMistakePly).toBeUndefined();
    expect(asWhite.summary.accuracy).toBeGreaterThan(95);
  });

  it('passes the position before the move, its ply and openingPly to the phase classifier', async () => {
    const seen: [string, number, number | undefined][] = [];
    const classifier: PhaseClassifier = (fen, ply, openingPly) => {
      seen.push([fen, ply, openingPly]);
      return ply >= 5 ? 'middlegame' : 'opening';
    };
    const analysis = await new GameAnalyzer(new ScriptedEngine(fens, SHALLOW, DEEP), classifier).analyzeGame(
      makeGame({ openingPly: 4 }),
    );
    expect(seen).toEqual(fens.slice(0, 7).map((f, i) => [f, i + 1, 4]));
    expect(analysis.summary).toMatchObject({ firstMistakePhase: 'middlegame', decisivePhase: 'middlegame' });
  });

  it('picks the first mistake and the largest loss independently', () => {
    const base = { san: 'x', uci: 'a1a2', before: { fen: '', depth: 1 }, after: { fen: '', depth: 1 } };
    const summary = summarize(
      'g',
      [
        { ...base, ply: 2, color: 'black', phase: 'opening', winProbBefore: 0.5, winProbAfter: 0.38, winProbLoss: 0.12, label: 'mistake' },
        { ...base, ply: 3, color: 'white', phase: 'middlegame', winProbBefore: 0.9, winProbAfter: 0.1, winProbLoss: 0.8, label: 'blunder' },
        { ...base, ply: 30, color: 'black', phase: 'endgame', winProbBefore: 0.6, winProbAfter: 0.2, winProbLoss: 0.4, label: 'blunder' },
      ],
      'black',
    );
    expect(summary).toMatchObject({ firstMistakePly: 2, firstMistakePhase: 'opening', decisivePhase: 'endgame' });
    expect(summary.counts).toMatchObject({ mistake: 1, blunder: 1 });
  });

  it('leaves the decisive phase empty when the user lost nothing', () => {
    expect(summarize('g', [], 'white')).toEqual({
      gameId: 'g',
      accuracy: 100,
      counts: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      phaseAccuracy: {},
      phaseMoves: {},
      theoryPly: 0,
    });
  });

  it('splits accuracy by phase and leaves theory out of the opening only', async () => {
    // Plies 1-4 opening, 5-6 middlegame, 7 endgame; theory covers plies 1-2.
    const classifier: PhaseClassifier = (_fen, ply) => (ply <= 4 ? 'opening' : ply <= 6 ? 'middlegame' : 'endgame');
    const analysis = await new GameAnalyzer(new ScriptedEngine(fens, SHALLOW, DEEP), classifier).analyzeGame(
      makeGame({ openingPly: 2 }),
    );
    const moves = analysis.moves!;
    const acc = (ply: number) => {
      const m = moves[ply - 1]!;
      return moveAccuracy(m.winProbBefore, m.winProbBefore - m.winProbLoss);
    };
    const { summary } = analysis;
    // Black plays plies 2 (theory), 4 and 6; Black has no endgame move, so it is omitted.
    expect(summary.theoryPly).toBe(2);
    expect(summary.phaseMoves).toEqual({ opening: 1, middlegame: 1 });
    expect(summary.phaseAccuracy).toEqual({ opening: acc(4), middlegame: acc(6) });
    expect(Object.keys(summary.phaseAccuracy!)).toEqual(Object.keys(summary.phaseMoves!));
    // The game accuracy still counts the theory move.
    expect(summary.accuracy).toBeCloseTo((acc(2) + acc(4) + acc(6)) / 3, 12);
  });

  it('rebuildSummary gives exactly the analyzer’s summary for the same game', async () => {
    const classifier: PhaseClassifier = (_fen, ply) => (ply <= 4 ? 'opening' : ply <= 6 ? 'middlegame' : 'endgame');
    const games = [
      makeGame(),
      makeGame({ playerColor: 'white', result: 'win' }),
      makeGame({ openingPly: 2 }),
      makeGame({ openingPly: 3, playerColor: 'white', result: 'win' }),
      makeGame({ sanMoves: [] }),
    ];
    for (const game of games) {
      for (const cls of [classifyPhase, classifier]) {
        const analysis = await new GameAnalyzer(new ScriptedEngine(fens, SHALLOW, DEEP), cls).analyzeGame(game);
        expect(rebuildSummary(game, analysis.moves!)).toEqual(analysis.summary);
      }
    }
  });

  it('stops on abort and rejects with AbortError', async () => {
    const controller = new AbortController();
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP, (n) => n === 3 && controller.abort());
    const err = await new GameAnalyzer(engine)
      .analyzeGame(makeGame(), { signal: controller.signal })
      .catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(engine.calls).toHaveLength(3);
  });

  it('handles a game with no moves', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW);
    const analysis = await new GameAnalyzer(engine).analyzeGame(makeGame({ sanMoves: [] }));
    expect(analysis.moves).toEqual([]);
    expect(engine.calls).toEqual([{ index: 0, depth: SHALLOW_DEPTH }]);
  });
});

describe('GameAnalyzer logging', () => {
  const logs = captureLogs();

  it('logs game_started and game_done with timing and result fields', async () => {
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP);
    const analysis = await new GameAnalyzer(engine).analyzeGame(makeGame());

    expect(logs.one('analyzer.game_started')).toMatchObject({
      level: 'debug',
      scope: 'analyzer',
      data: { gameId: 'lichess:abc', plies: 7 },
    });
    const done = logs.one('analyzer.game_done');
    expect(done).toMatchObject({
      level: 'info',
      scope: 'analyzer',
      data: {
        gameId: 'lichess:abc',
        engine: 'scripted',
        plies: 7,
        positions: 8,
        searches: 9,
        deepRechecks: 2,
        mistakes: 0,
        blunders: 1,
        accuracy: Math.round(analysis.summary.accuracy * 10) / 10,
        phaseAccuracy: { opening: Math.round(analysis.summary.phaseAccuracy!.opening! * 10) / 10 },
        phaseMoves: { opening: 3 },
      },
    });
    for (const key of ['shallowMs', 'deepMs', 'ms', 'msPerPosition']) {
      expect(typeof done.data![key], key).toBe('number');
    }
    expect(done.message).toMatch(/^Analyzed game lichess:abc: 7 moves in \d+\.\d s$/);
    expect(logs.entries('analyzer.game_failed')).toEqual([]);
  });

  it('logs game_failed with a readable message, the ply and the position for an illegal move', async () => {
    const game = makeGame({ sanMoves: ['e4', 'e5', 'Ke3'] });
    const engine = new ScriptedEngine(fens, SHALLOW);
    await expect(new GameAnalyzer(engine).analyzeGame(game)).rejects.toThrow('Illegal move 2. Ke3 in game lichess:abc');

    const failed = logs.one('analyzer.game_failed');
    expect(failed).toMatchObject({
      level: 'error',
      message: 'Could not analyze game lichess:abc: Illegal move 2. Ke3 in game lichess:abc',
      data: { gameId: 'lichess:abc', ply: 3, fen: fens[2] },
      error: { name: 'ReplayError', message: 'Illegal move 2. Ke3 in game lichess:abc' },
    });
    expect(engine.calls).toEqual([]);
  });

  it('logs the position the engine failed on', async () => {
    const shallow = { ...SHALLOW };
    delete shallow[4];
    const engine = new ScriptedEngine(fens, shallow);
    await expect(new GameAnalyzer(engine).analyzeGame(makeGame())).rejects.toThrow('no script for 4');
    expect(logs.one('analyzer.game_failed')).toMatchObject({
      data: { gameId: 'lichess:abc', ply: 4, fen: fens[4] },
      error: { message: expect.stringContaining('no script for 4') },
    });
  });

  it('treats an abort as a stop, not a failure', async () => {
    const controller = new AbortController();
    const engine = new ScriptedEngine(fens, SHALLOW, DEEP, (n) => n === 2 && controller.abort());
    await expect(new GameAnalyzer(engine).analyzeGame(makeGame(), { signal: controller.signal })).rejects.toSatisfy(isAbortError);
    expect(logs.entries('analyzer.game_failed')).toEqual([]);
    expect(logs.one('analyzer.game_aborted')).toMatchObject({ level: 'debug', data: { gameId: 'lichess:abc' } });
  });
});
