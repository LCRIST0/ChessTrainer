import archives from './__fixtures__/chesscom-archives.json';
import oct from './__fixtures__/chesscom-2025-10.json';
import nov from './__fixtures__/chesscom-2025-11.json';
import dec from './__fixtures__/chesscom-2025-12.json';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { fakeFetch, instantSleep, jsonResponse } from './__fixtures__/fakeFetch';
import {
  ChessComSource,
  classifyChessComGame,
  mapChessComGame,
  monthLabel,
  parseClocks,
  selectArchives,
  toResult,
} from './chesscom';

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

  it('turns network failures into readable, step-named errors after retrying', async () => {
    const timer = instantSleep();
    let calls = 0;
    const src = new ChessComSource(
      async () => {
        calls++;
        throw new TypeError('Failed to fetch');
      },
      { sleep: timer.sleep, isOnline: () => true },
    );
    await expect(src.fetchGames('lcrist0')).rejects.toThrow(
      'Chess.com: could not load the archive list for lcrist0 (blocked by the browser or offline) after 3 attempts.',
    );
    expect(calls).toBe(3);
  });

  it('retries a month that fails once without CORS headers, then continues', async () => {
    let novCalls = 0;
    const fake = fakeFetch({
      [`${BASE}/archives`]: () => jsonResponse(archives),
      [`${BASE}/2025/10`]: () => jsonResponse(oct),
      [`${BASE}/2025/11`]: () => {
        novCalls++;
        if (novCalls === 1) throw new TypeError('Failed to fetch');
        return jsonResponse(nov);
      },
      [`${BASE}/2025/12`]: () => jsonResponse(dec),
    });
    const src = new ChessComSource(fake.fetch, { sleep: instantSleep().sleep });
    const games = await src.fetchGames('TestUser');
    expect(games).toHaveLength(5);
    expect(novCalls).toBe(2);
  });

  it('names the month when a monthly archive keeps failing', async () => {
    const fake = fakeFetch({
      [`${BASE}/archives`]: () => jsonResponse(archives),
      [`${BASE}/2025/10`]: () => new Response('', { status: 503 }),
    });
    const src = new ChessComSource(fake.fetch, { sleep: instantSleep().sleep });
    await expect(src.fetchGames('TestUser')).rejects.toMatchObject({
      message: 'Chess.com: could not load games for 2025/10 (HTTP 503) after 3 attempts.',
      status: 503,
    });
  });
});

describe('ChessComSource logging', () => {
  let sink: MemorySink;
  beforeEach(() => {
    resetLogging(); // drop entries buffered by earlier tests
    sink = new MemorySink();
    configureLogging({ sinks: [sink] });
  });
  afterEach(() => resetLogging());

  it('logs the archive list, each month with skip reasons, and the total', async () => {
    const { src } = source();
    await src.fetchGames('TestUser');
    const info = sink.snapshot().filter((e) => e.scope === 'import.chesscom');

    expect(info.find((e) => e.event === 'chesscom.archives_loaded')?.data).toEqual({
      username: 'testuser',
      months: 3,
      selected: ['2025/10', '2025/11', '2025/12'],
    });
    const months = info.filter((e) => e.event === 'chesscom.month_done');
    expect(months.map((e) => [e.data?.month, e.data?.kept])).toEqual([
      ['2025/10', 1],
      ['2025/11', 2],
      ['2025/12', 2],
    ]);
    expect(months[1]?.data?.skipped).toMatchObject({ variant: 1 });
    expect(months[2]?.data?.skipped).toMatchObject({ customStart: 1 });
    expect(months[0]?.data?.ms).toEqual(expect.any(Number));
    expect(info.at(-1)).toMatchObject({
      level: 'info',
      event: 'chesscom.fetch_done',
      data: { username: 'testuser', games: 5, ms: expect.any(Number) },
    });
  });

  it('warns about a PGN it cannot parse instead of dropping it silently', async () => {
    const broken = {
      url: 'https://www.chess.com/game/live/13',
      uuid: 'uuid-broken',
      rules: 'chess',
      end_time: 1762300000,
      pgn: '[Event "Live Chess"]\n\n1. e4 e5 2. Ke3 1-0\n',
      white: { username: 'TestUser', result: 'win' },
      black: { username: 'Opp', result: 'resigned' },
    };
    const fake = fakeFetch({
      [`${BASE}/archives`]: () => jsonResponse({ archives: [`${BASE}/2025/11`] }),
      [`${BASE}/2025/11`]: () => jsonResponse({ games: [broken, ...nov.games] }),
    });
    const games = await new ChessComSource(fake.fetch).fetchGames('TestUser');
    expect(games.map((g) => g.siteGameId)).not.toContain('uuid-broken');

    const warn = sink.snapshot().filter((e) => e.event === 'chesscom.pgn_parse_failed');
    expect(warn).toEqual([
      expect.objectContaining({ level: 'warn', data: { url: 'https://www.chess.com/game/live/13' } }),
    ]);
    const month = sink.snapshot().find((e) => e.event === 'chesscom.month_done');
    expect(month?.data?.skipped).toMatchObject({ pgnParseFailed: 1, variant: 1 });
  });
});

describe('chess.com helpers', () => {
  it('labels archive months and names skip reasons', () => {
    expect(monthLabel(`${BASE}/2026/11`)).toBe('2026/11');
    expect(classifyChessComGame({ rules: 'chess960' }, 'u')).toEqual({ skip: 'variant' });
    expect(classifyChessComGame({ rules: 'chess', end_time: 1, pgn: '1. e4', white: { username: 'x' } }, 'u')).toEqual({
      skip: 'notPlayer',
    });
  });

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
