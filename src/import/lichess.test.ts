import ndjson from './__fixtures__/lichess-games.ndjson?raw';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { byteChunks, fakeFetch, instantSleep, streamOf } from './__fixtures__/fakeFetch';
import { LichessSource, classifyLichessGame, mapLichessGame } from './lichess';

const USER_URL = 'https://lichess.org/api/games/user/TestUser';

function source(chunkCuts: number[] = []) {
  const fake = fakeFetch({
    [USER_URL]: () => new Response(streamOf(byteChunks(ndjson, chunkCuts)), { status: 200 }),
  });
  return { src: new LichessSource(fake.fetch), calls: fake.calls };
}

describe('LichessSource', () => {
  it('requests the NDJSON export with clocks and PGN, without evals', async () => {
    const { src, calls } = source();
    await src.fetchGames('TestUser', { since: 1700000000000 });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe(USER_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      since: '1700000000000',
      moves: 'true',
      clocks: 'true',
      pgnInJson: 'true',
      opening: 'false',
      evals: 'false',
    });
    expect(new Headers(calls[0]!.init?.headers).get('Accept')).toBe('application/x-ndjson');
  });

  it('maps standard games and skips variants and games without moves', async () => {
    const { src } = source();
    const onGame = vi.fn();
    const games = await src.fetchGames('TestUser', { onGame });
    expect(games.map((g) => g.id)).toEqual([
      'lichess:aaaa1111',
      'lichess:bbbb2222',
      'lichess:cccc3333',
      'lichess:ffff6666',
    ]);
    expect(onGame).toHaveBeenCalledTimes(4);
    expect(onGame.mock.calls[0]![0]).toBe(games[0]);
  });

  it('maps fields from the export format', async () => {
    const { src } = source();
    const [win, loss, draw, corr] = await src.fetchGames('TestUser');

    expect(win).toEqual({
      id: 'lichess:aaaa1111',
      site: 'lichess',
      siteGameId: 'aaaa1111',
      url: 'https://lichess.org/aaaa1111',
      username: 'TestUser',
      playedAt: 1764000300000,
      timeClass: 'blitz',
      timeControl: '180+2',
      rated: true,
      playerColor: 'white',
      result: 'win',
      playerRating: 1500,
      opponentName: 'Jürgen',
      opponentRating: 1520,
      pgn: expect.stringContaining('[Site "https://lichess.org/aaaa1111"]'),
      sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
      clocksMs: [180030, 180030, 178500, 177020, 175000, 174000],
    });

    // Username matched case-insensitively; ultraBullet folds into bullet.
    expect(loss).toMatchObject({ playerColor: 'black', result: 'loss', timeClass: 'bullet', timeControl: '15+0' });
    expect(draw).toMatchObject({ playerColor: 'black', result: 'draw', opponentName: 'AI level 3', rated: false });
    expect(draw?.opponentRating).toBeUndefined();
    expect(draw?.clocksMs).toBeUndefined();
    expect(corr).toMatchObject({
      timeClass: 'correspondence',
      timeControl: '1/259200',
      opponentName: 'Anonymous',
      result: 'loss',
    });
  });

  it('gives the same result when the stream is cut mid-line', async () => {
    const whole = await source().src.fetchGames('TestUser');
    const cut = await source([1, 50, 777, 1500, 1501, 2222]).src.fetchGames('TestUser');
    expect(cut).toEqual(whole);
  });

  it('keeps only games that ended strictly after `since`', async () => {
    const { src } = source();
    const games = await src.fetchGames('TestUser', { since: 1763900020000 });
    expect(games.map((g) => g.siteGameId)).toEqual(['aaaa1111']);
  });

  it('reports unknown users and rate limits readably', async () => {
    const missing = new LichessSource(fakeFetch({}).fetch);
    await expect(missing.fetchGames('nobody')).rejects.toThrow('Lichess: user "nobody" not found.');
    const limited = new LichessSource(
      fakeFetch({ 'https://lichess.org/api/games/user/x': () => new Response('', { status: 429 }) }).fetch,
      { sleep: instantSleep().sleep },
    );
    await expect(limited.fetchGames('x')).rejects.toThrow(/too many requests/);
  });

  it('honors an aborted signal', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(source().src.fetchGames('TestUser', { signal: ctrl.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('is defensive about missing fields', () => {
    expect(mapLichessGame({}, 'u')).toBeUndefined();
    expect(mapLichessGame({ id: 'x', moves: 'e4' }, 'u')).toBeUndefined(); // user not a player
    const g = mapLichessGame(
      { id: 'x', moves: 'e4', lastMoveAt: 1, players: { white: { user: { name: 'u' } } } },
      'U',
    );
    expect(g).toMatchObject({ playerColor: 'white', result: 'draw', opponentName: 'Anonymous', rated: false });
  });
});

describe('LichessSource logging and failures', () => {
  let sink: MemorySink;
  beforeEach(() => {
    resetLogging(); // drop entries buffered by earlier tests
    sink = new MemorySink();
    configureLogging({ sinks: [sink] });
  });
  afterEach(() => resetLogging());

  it('logs start and finish with skip counts', async () => {
    const { src } = source();
    const games = await src.fetchGames('TestUser');
    const entries = sink.snapshot().filter((e) => e.scope === 'import.lichess');
    expect(entries[0]).toMatchObject({
      level: 'info',
      event: 'lichess.fetch_started',
      data: { username: 'TestUser', since: null },
    });
    const done = entries.find((e) => e.event === 'lichess.fetch_done');
    expect(done?.data).toMatchObject({
      username: 'TestUser',
      games: games.length,
      ms: expect.any(Number),
      skipped: { variant: expect.any(Number), status: expect.any(Number), noMoves: expect.any(Number), notPlayer: expect.any(Number) },
    });
  });

  it('names the step when the stream breaks mid-download', async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError('network error'));
      },
    });
    const src = new LichessSource(fakeFetch({ [USER_URL]: () => new Response(broken, { status: 200 }) }).fetch);
    await expect(src.fetchGames('TestUser')).rejects.toThrow(
      'Lichess: connection lost while trying to load games for TestUser (network error).',
    );
  });

  it('names skip reasons', () => {
    expect(classifyLichessGame({ id: 'x', variant: 'chess960', moves: 'e4' }, 'u')).toEqual({ skip: 'variant' });
    expect(classifyLichessGame({ id: 'x', status: 'aborted', moves: 'e4' }, 'u')).toEqual({ skip: 'status' });
    expect(classifyLichessGame({ id: 'x' }, 'u')).toEqual({ skip: 'noMoves' });
  });
});
