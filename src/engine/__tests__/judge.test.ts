import { Chess } from 'chess.js';
import { DEEP_DEPTH } from '@/core/constants';
import type { Engine, EvaluateOptions } from '@/core/contracts';
import type { PositionEval } from '@/core/types';
import { createMoveJudge } from '../judge';
import { labelMove } from '../labels';
import { cpToWinProb } from '../winProb';
import { captureLogs } from './logCapture';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function fenAfter(sans: string[], from = START): string {
  const c = new Chess(from);
  for (const s of sans) c.move(s);
  return c.fen();
}

const epd = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Engine scripted per position (EPD); cp is White's view, best is SAN. */
class Scripted implements Engine {
  readonly id = 'scripted';
  calls: { fen: string; depth: number }[] = [];
  inits = 0;
  private evals = new Map<string, { cp: number; best?: string }>();
  /** Runs inside evaluate(), before it answers (e.g. to abort mid-search). */
  during?: () => void;

  set(line: string[], ev: { cp: number; best?: string }): this {
    this.evals.set(epd(fenAfter(line)), ev);
    return this;
  }
  async init() {
    this.inits++;
  }
  async evaluate(fen: string, opts: EvaluateOptions): Promise<PositionEval> {
    this.calls.push({ fen, depth: opts.depth });
    this.during?.();
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const ev = this.evals.get(epd(fen)) ?? { cp: 0 };
    const out: PositionEval = { fen, depth: opts.depth, cp: ev.cp };
    if (ev.best) out.bestMoveUci = new Chess(fen).move(ev.best).lan;
    return out;
  }
  terminate() {}
}

describe('createMoveJudge', () => {
  const logs = captureLogs();

  it('playing the best move costs one search and reuses its score', async () => {
    const engine = new Scripted().set([], { cp: 30, best: 'e4' });
    const judge = createMoveJudge({ engine });
    const v = await judge.judge(START, 'e4');
    expect(engine.calls).toEqual([{ fen: START, depth: DEEP_DEPTH }]);
    expect(engine.inits).toBe(1);
    expect(v).toMatchObject({ san: 'e4', uci: 'e2e4', bestSan: 'e4', bestUci: 'e2e4', winProbLoss: 0, label: 'best' });
    expect(v.after).toEqual({ fen: fenAfter(['e4']), depth: DEEP_DEPTH, cp: 30 });
    expect(v.best).toEqual(v.after);
    const done = logs.one('judge.done');
    expect(done.level).toBe('debug');
    expect(typeof done.data?.ms).toBe('number');
  });

  it('measures the loss for White against the best line', async () => {
    const engine = new Scripted().set([], { cp: 30, best: 'e4' }).set(['a3'], { cp: -200 });
    const judge = createMoveJudge({ engine, depth: 10 });
    const v = await judge.judge(START, 'a3');
    expect(engine.calls.map((c) => c.depth)).toEqual([10, 10]);
    const loss = cpToWinProb(30) - cpToWinProb(-200);
    expect(v.winProbLoss).toBeCloseTo(loss, 10);
    expect(v.label).toBe(labelMove(loss, 'a2a3', 'e2e4'));
    expect(v).toMatchObject({ san: 'a3', bestSan: 'e4', after: { cp: -200, fen: fenAfter(['a3']) }, best: { cp: 30, fen: fenAfter(['e4']) } });
  });

  it('measures the loss for Black, from White-view scores', async () => {
    const engine = new Scripted().set(['e4'], { cp: 30, best: 'c5' }).set(['e4', 'g5'], { cp: 300 });
    const v = await createMoveJudge({ engine }).judge(fenAfter(['e4']), 'g5');
    expect(v.winProbLoss).toBeCloseTo(cpToWinProb(300) - cpToWinProb(30), 10);
    expect(v.label).toBe('blunder');
  });

  it('never reports a negative loss', async () => {
    // Depth noise: the "worse" move scores better than the best line.
    const engine = new Scripted().set([], { cp: 30, best: 'e4' }).set(['d4'], { cp: 40 });
    const v = await createMoveJudge({ engine }).judge(START, 'd4');
    expect(v.winProbLoss).toBe(0);
    expect(v.label).toBe('good');
  });

  it('caches per position and move, ignoring move counters, with LRU eviction', async () => {
    const engine = new Scripted().set([], { cp: 30, best: 'e4' });
    const judge = createMoveJudge({ engine, cacheSize: 2 });
    const first = await judge.judge(START, 'a3');
    const calls = engine.calls.length;
    expect(await judge.judge(START.replace(' 0 1', ' 4 9'), 'a2a3')).toBe(first);
    expect(engine.calls.length).toBe(calls);

    await judge.judge(START, 'h3');
    await judge.judge(START, 'a3'); // refreshes a3, so h3 is now the oldest
    await judge.judge(START, 'b3'); // evicts h3
    expect(judge.cacheSize).toBe(2);
    const before = engine.calls.length;
    await judge.judge(START, 'a3');
    expect(engine.calls.length).toBe(before);
    await judge.judge(START, 'h3');
    expect(engine.calls.length).toBe(before + 2);
  });

  it('honors an aborted signal before and during the search, and caches nothing', async () => {
    const engine = new Scripted().set([], { cp: 30, best: 'e4' });
    const judge = createMoveJudge({ engine });
    const pre = new AbortController();
    pre.abort();
    await expect(judge.judge(START, 'a3', { signal: pre.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(engine.calls).toHaveLength(0);

    const mid = new AbortController();
    engine.during = () => mid.abort();
    await expect(judge.judge(START, 'a3', { signal: mid.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(judge.cacheSize).toBe(0);
    expect(logs.entries('judge.done')).toHaveLength(0);
  });

  it('rejects an illegal move with a readable error', async () => {
    const engine = new Scripted();
    await expect(createMoveJudge({ engine }).judge(START, 'e5')).rejects.toThrow(/not a legal move/);
    expect(engine.calls).toHaveLength(0);
  });

  it('without a reported best move, judges the move on its own', async () => {
    const engine = new Scripted().set(['a3'], { cp: 10 });
    const v = await createMoveJudge({ engine }).judge(START, 'a3');
    expect(v).toMatchObject({ bestSan: 'a3', winProbLoss: 0, after: { cp: 10 } });
  });
});
