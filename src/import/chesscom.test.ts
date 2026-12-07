import archives from './__fixtures__/chesscom-archives.json';
import oct from './__fixtures__/chesscom-2025-10.json';
import nov from './__fixtures__/chesscom-2025-11.json';
import dec from './__fixtures__/chesscom-2025-12.json';
import { fakeFetch, jsonResponse } from './__fixtures__/fakeFetch';
import { ChessComSource, mapChessComGame, parseClocks, selectArchives, toResult } from './chesscom';

const BASE = 'https://api.chess.com/pub/player/testuser/games';

function source() {
  const fake = fakeFetch({
    [`${BASE}/archives`]: () => jsonResponse(archives),
    [`${BASE}/2025/10`]: () => jsonResponse(oct),
    [`${BASE}/2025/11`]: () => jsonResponse(nov),
    [`${BASE}/2025/12`]: () => jsonResponse(dec),
  });
  return { src: new ChessComSource(fake.fetch), calls: fake.calls };
}

describe('ChessComSource', () => {
  it('fetches every monthly archive oldest first, as JSON, when there is no `since`', async () => {
    const { src, calls } = source();
    const onGame = vi.fn();
    const games = await src.fetchGames('TestUser', { onGame });
    expect(calls.map((c) => c.url)).toEqual([
      `${BASE}/archives`,
      `${BASE}/2025/10`,
      `${BASE}/2025/11`,
      `${BASE}/2025/12`,
    ]);
    // chess960 (uuid-c) and the custom start position (uuid-f) are skipped.
    expect(games.map((g) => g.id)).toEqual([
      'chesscom:uuid-g',
      'chesscom:uuid-a',
      'chesscom:uuid-b',
      'chesscom:987654',
      'chesscom:uuid-e',
    ]);
    expect(onGame).toHaveBeenCalledTimes(5);
  });

  it('only fetches months that can hold games after `since`, and filters exclusively', async () => {
    const { src, calls } = source();
    const since = 1763000000 * 1000; // exactly uuid-b's end time (Nov 2025)
    const games = await src.fetchGames('TestUser', { since });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/archives`, `${BASE}/2025/11`, `${BASE}/2025/12`]);
    expect(games.map((g) => g.siteGameId)).toEqual(['987654', 'uuid-e']);
  });

  it('maps fields, colors, results and clocks', async () => {
    const { src } = source();
    const games = await src.fetchGames('testuser');
    const byId = Object.fromEntries(games.map((g) => [g.siteGameId, g]));

    expect(byId['uuid-a']).toEqual({
      id: 'chesscom:uuid-a',
      site: 'chesscom',
      siteGameId: 'uuid-a',
      url: 'https://www.chess.com/game/live/222222',
      username: 'TestUser',
      playedAt: 1762300000000,
      timeClass: 'blitz',
      timeControl: '180+2',
      rated: true,
      playerColor: 'white',
      result: 'win',
      playerRating: 1205,
      opponentName: 'Opp',
      opponentRating: 1190,
      pgn: nov.games[0]!.pgn,
      sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
      clocksMs: [179900, 178100, 177000, 175500, 174200, 170000],
    });
    expect(byId['uuid-b']).toMatchObject({ playerColor: 'black', result: 'loss', timeClass: 'bullet', opponentName: 'Bully' });
    expect(byId['uuid-b']?.clocksMs).toEqual([59800, 59100, 58400]);
    expect(byId['987654']).toMatchObject({
      playerColor: 'black',
      result: 'draw',
      timeClass: 'correspondence',
      timeControl: '1/86400',
      rated: false,
      url: 'https://www.chess.com/game/daily/987654',
    });
    expect(byId['987654']?.sanMoves).toHaveLength(8);
    expect(byId['987654']?.clocksMs).toBeUndefined();
    expect(byId['uuid-e']).toMatchObject({ result: 'draw', timeClass: 'rapid' });
  });

  it('reports unknown users readably and honors abort', async () => {
    const missing = new ChessComSource(fakeFetch({}).fetch);
    await expect(missing.fetchGames('Nobody')).rejects.toThrow('Chess.com: user "Nobody" not found.');

    const ctrl = new AbortController();
    const { src, calls } = source();
    const pending = src.fetchGames('TestUser', { signal: ctrl.signal, onGame: () => ctrl.abort() });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(2); // archives + first month, then stopped
  });

  it('turns network failures into readable errors', async () => {
    const src = new ChessComSource(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(src.fetchGames('x')).rejects.toThrow('Chess.com: network error (Failed to fetch).');
  });
});

describe('chess.com helpers', () => {
  it('maps result codes', () => {
    expect(toResult('win')).toBe('win');
    for (const code of ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']) {
      expect(toResult(code)).toBe('draw');
    }
    for (const code of ['checkmated', 'resigned', 'timeout', 'abandoned', 'lose', undefined]) {
      expect(toResult(code)).toBe('loss');
    }
  });

  it('parses %clk comments with and without tenths', () => {
    expect(parseClocks('1. e4 {[%clk 1:00:00]} 1... e5 {[%clk 0:00:05.3]}')).toEqual([3600000, 5300]);
    expect(parseClocks('1. e4 e5')).toEqual([]);
  });

  it('selects archive months by UTC month of `since`', () => {
    const urls = [`${BASE}/2025/12`, `${BASE}/2024/01`, `${BASE}/2025/11`, 'garbage', 42];
    expect(selectArchives(urls)).toEqual([`${BASE}/2024/01`, `${BASE}/2025/11`, `${BASE}/2025/12`]);
    expect(selectArchives(urls, Date.UTC(2025, 10, 30, 23, 59))).toEqual([`${BASE}/2025/11`, `${BASE}/2025/12`]);
    expect(selectArchives(urls, Date.UTC(2025, 11, 1))).toEqual([`${BASE}/2025/12`]);
  });

  it('skips games it cannot map', () => {
    expect(mapChessComGame({}, 'u')).toBeUndefined();
    expect(mapChessComGame({ ...nov.games[0]!, pgn: '1. e4 Ke7?? garbage' }, 'TestUser')).toBeUndefined();
    expect(mapChessComGame(nov.games[0]!, 'someone-else')).toBeUndefined();
  });
});
