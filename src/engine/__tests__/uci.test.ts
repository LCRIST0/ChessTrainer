import { parseBestMove, parseInfoLine, sideToMove, toWhitePov } from '../uci';

const WHITE_TO_MOVE = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

describe('parseInfoLine', () => {
  it('parses depth, cp score, multipv and pv', () => {
    const info = parseInfoLine(
      'info depth 10 seldepth 21 multipv 1 score cp 32 nodes 25009 nps 104204 hashfull 9 time 240 pv g1f3 b8c6 b1c3',
    );
    expect(info).toEqual({ depth: 10, multipv: 1, cp: 32, pv: ['g1f3', 'b8c6', 'b1c3'] });
  });

  it('parses mate scores, including negative ones', () => {
    expect(parseInfoLine('info depth 5 multipv 1 score mate 3 pv h5f7')).toMatchObject({ mate: 3 });
    expect(parseInfoLine('info depth 5 multipv 2 score mate -2 pv a2a3')).toMatchObject({ mate: -2, multipv: 2 });
    expect(parseInfoLine('info depth 0 score mate 0')).toMatchObject({ depth: 0, mate: 0, pv: [] });
  });

  it('flags bound scores', () => {
    expect(parseInfoLine('info depth 12 score cp 40 lowerbound nodes 10 pv e2e4')).toMatchObject({
      cp: 40,
      bound: 'lower',
      pv: ['e2e4'],
    });
    expect(parseInfoLine('info depth 12 score cp -15 upperbound')).toMatchObject({ cp: -15, bound: 'upper' });
  });

  it('defaults multipv to 1', () => {
    expect(parseInfoLine('info depth 1 score cp 12 pv b1c3')?.multipv).toBe(1);
  });

  it('ignores lines without a score', () => {
    expect(parseInfoLine('info string NNUE evaluation using nn-61e7af4bb97d.nnue')).toBeNull();
    expect(parseInfoLine('info string depth 5 score cp 3')).toBeNull();
    expect(parseInfoLine('info depth 7 currmove e2e4 currmovenumber 1')).toBeNull();
    expect(parseInfoLine('bestmove e2e4')).toBeNull();
  });
});

describe('parseBestMove', () => {
  it('parses bestmove with and without ponder', () => {
    expect(parseBestMove('bestmove g1f3 ponder b8c6')).toEqual({ bestmove: 'g1f3', ponder: 'b8c6' });
    expect(parseBestMove('bestmove e7e8q')).toEqual({ bestmove: 'e7e8q' });
  });

  it('treats (none) as no move', () => {
    expect(parseBestMove('bestmove (none)')).toEqual({});
  });

  it('ignores other lines', () => {
    expect(parseBestMove('info depth 1 score cp 1')).toBeNull();
  });
});

describe('side to move flip', () => {
  it('reads the side to move from the FEN', () => {
    expect(sideToMove(WHITE_TO_MOVE)).toBe('white');
    expect(sideToMove(BLACK_TO_MOVE)).toBe('black');
  });

  it('keeps scores as-is when White is to move', () => {
    expect(toWhitePov({ cp: 35 }, WHITE_TO_MOVE)).toEqual({ cp: 35 });
    expect(toWhitePov({ mate: -2 }, WHITE_TO_MOVE)).toEqual({ mate: -2 });
  });

  it('negates scores when Black is to move', () => {
    expect(toWhitePov({ cp: 35 }, BLACK_TO_MOVE)).toEqual({ cp: -35 });
    expect(toWhitePov({ mate: 2 }, BLACK_TO_MOVE)).toEqual({ mate: -2 });
    expect(toWhitePov({ mate: -1 }, BLACK_TO_MOVE)).toEqual({ mate: 1 });
  });

  it('never produces negative zero', () => {
    expect(Object.is(toWhitePov({ cp: 0 }, BLACK_TO_MOVE).cp, 0)).toBe(true);
    expect(Object.is(toWhitePov({ mate: 0 }, BLACK_TO_MOVE).mate, 0)).toBe(true);
  });
});
