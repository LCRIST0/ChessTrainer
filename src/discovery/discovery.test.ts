import { DETECT_MIN_REPLY_SHARE } from '@/core/constants';
import type { DetectedLine } from '@/core/contracts';
import { createCatalogFromRows } from '@/import/catalog';
import { createOpeningLookup, openingDataFromRows } from '@/import/openings';
import { OPENING_ROWS } from '@/import/__fixtures__/openingRows';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { createDatabase, type ChessTrainerDB } from '@/storage/db';
import { DexieGameRepository } from '@/storage/gameRepository';
import { STARTER_REASON, createDiscovery } from './discovery';
import { START_EPD, formatMoves } from './tree';
import {
  BLACK,
  ITALIAN_ANALYSES,
  NEWEST,
  NOW,
  WHITE_C4,
  WHITE_D4,
  WHITE_E4,
  WHITE_EXCLUDED,
} from './__fixtures__/games';

const catalog = createCatalogFromRows(OPENING_ROWS);
const lookup = createOpeningLookup(openingDataFromRows(OPENING_ROWS));

let db: ChessTrainerDB;
let repo: DexieGameRepository;
let sink: MemorySink;

beforeEach(async () => {
  resetLogging();
  sink = new MemorySink();
  configureLogging({ sinks: [sink] });
  db = createDatabase(`test-${crypto.randomUUID()}`);
  repo = new DexieGameRepository(db);
  await repo.upsertGames([...WHITE_E4, ...WHITE_D4, ...WHITE_C4, ...WHITE_EXCLUDED, ...BLACK, NEWEST]);
  for (const a of ITALIAN_ANALYSES) await repo.saveAnalysis(a);
});

afterEach(async () => {
  await db.delete();
  resetLogging();
});

const discovery = (openings: Parameters<typeof createDiscovery>[0]['openings'] = lookup) =>
  createDiscovery({ repo, catalog, openings, now: () => NOW });

/** "e4 e5 Nf3" path of SAN moves to an edge, for readable assertions. */
function edgeAt(line: DetectedLine, path: string): DetectedLine['edges'][number] | undefined {
  const moves = path.split(' ');
  let epd = START_EPD;
  let found: DetectedLine['edges'][number] | undefined;
  for (const m of moves) {
    found = line.edges.find((e) => e.fromEpd === epd && e.san === m);
    if (!found) return undefined;
    epd = found.toEpd;
  }
  return found;
}

describe('detectFromGames: White', () => {
  it('splits lines by first move, skips moves below the minimum, and ignores ineligible games', async () => {
    const lines = await discovery().detectFromGames('white');
    // 1.c4 (2 games) and 1.Nf3 (old games) are not lines.
    expect(lines.map((l) => [l.edges[0]?.san, l.games])).toEqual([
      ['e4', 11],
      ['d4', 3],
    ]);
    expect(lines[0]!.results).toEqual({ games: 11, wins: 4, draws: 2, losses: 5, score: 5 / 11 });
    expect(lines.every((l) => l.color === 'white')).toBe(true);
  });

  it("follows the user's most frequent move and opponent replies above the share threshold", async () => {
    const [e4] = await discovery().detectFromGames('white');
    // After 1.e4: e5 8/11, c6 2/11 kept; c5 1/11 is below 10%.
    expect(edgeAt(e4!, 'e4 e5')).toMatchObject({ side: 'opponent', share: 8 / 11, ply: 2, origin: 'games' });
    expect(edgeAt(e4!, 'e4 c6')?.share).toBeCloseTo(2 / 11);
    expect(edgeAt(e4!, 'e4 c5')).toBeUndefined();
    expect(1 / 11).toBeLessThan(DETECT_MIN_REPLY_SHARE);
    // 2.Nf3 (6 games) beats 2.Bc4 (2 games).
    expect(edgeAt(e4!, 'e4 e5 Nf3')).toMatchObject({ side: 'user', ply: 3 });
    expect(edgeAt(e4!, 'e4 e5 Bc4')).toBeUndefined();
    expect(edgeAt(e4!, 'e4 e5 Nf3 d6')?.share).toBeCloseTo(1 / 6);
    expect(edgeAt(e4!, 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3')).toMatchObject({ side: 'user', ply: 7, uci: 'c2c3' });
    // Only 2 games reach 1.e4 c6 and 3...Nf6, and 1 reaches 2...d6: no user move there.
    expect(e4!.edges.filter((e) => e.side === 'user').map((e) => e.san)).toEqual(['e4', 'Nf3', 'Bc4', 'c3']);
    // The opponent edge into a thin branch stays, so the builder can fill the answer later.
    expect(edgeAt(e4!, 'e4 e5 Nf3 Nc6 Bc4 Nf6')?.share).toBeCloseTo(2 / 5);
    expect(e4!.edges.every((e) => e.ply <= 16 && e.fromFen.split(' ').length === 6)).toBe(true);
  });

  it('names the line after the deepest named opening of its main line', async () => {
    const [e4, d4] = await discovery().detectFromGames('white');
    expect(e4).toMatchObject({ family: 'Italian Game', name: 'Italian Game: Classical Variation', eco: 'C53' });
    expect(d4).toMatchObject({ family: "Queen's Gambit Declined", name: "Queen's Gambit Declined", eco: 'D30' });
  });

  it('warns when analyses show the usual move loses, naming the engine move', async () => {
    const [e4] = await discovery().detectFromGames('white');
    const c3 = edgeAt(e4!, 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3');
    expect(c3?.engineWarning?.betterSan).toBe('d4');
    expect(c3?.engineWarning?.winProbLoss).toBeCloseTo(0.08);
    // 3.Bc4 averages 1% loss: below the inaccuracy threshold.
    expect(edgeAt(e4!, 'e4 e5 Nf3 Nc6 Bc4')?.engineWarning).toBeUndefined();
    expect(edgeAt(e4!, 'e4')?.engineWarning).toBeUndefined();
  });

  it('logs the detection with its duration', async () => {
    await discovery().detectFromGames('white');
    const entry = sink.snapshot().find((e) => e.event === 'discovery.detected');
    expect(entry).toMatchObject({ level: 'info', scope: 'openings', data: { color: 'white', lines: 2, games: 14 } });
    expect(entry?.data?.ms).toEqual(expect.any(Number));
  });
});

describe('detectFromGames: Black', () => {
  it("splits by the opponent's first move and the user's reply", async () => {
    const lines = await discovery().detectFromGames('black');
    expect(lines.map((l) => [l.edges[0]?.san, l.edges[1]?.san, l.games])).toEqual([
      ['e4', 'c6', 5],
      ['d4', 'd5', 3],
    ]);
    const [caro, slav] = lines;
    // The first move's share is over all Black games (6 of 9 began 1.e4).
    expect(caro!.edges[0]).toMatchObject({ side: 'opponent', ply: 1, share: 6 / 9 });
    expect(caro!.edges[1]).toMatchObject({ side: 'user', ply: 2 });
    expect(caro).toMatchObject({ family: 'Caro-Kann Defense', name: 'Caro-Kann Defense: Advance Variation', eco: 'B12' });
    expect(edgeAt(caro!, 'e4 c6 d4 d5')?.side).toBe('user');
    expect(slav).toMatchObject({ name: 'Slav Defense', results: { games: 3, losses: 3, score: 0 } });
  });

  it('names lines through the catalog when the lookup is unavailable', async () => {
    const lines = await discovery(async () => undefined).detectFromGames('black');
    expect(lines[0]?.name).toBe('Caro-Kann Defense: Advance Variation');
  });
});

describe('suggestions', () => {
  it('lists most played, needs work and starter openings with reasons', async () => {
    const all = await discovery().suggestions();
    const kinds = all.map((s) => `${s.kind}:${s.color}:${s.name}`);
    expect(kinds).toEqual([
      'most_played:white:Italian Game: Classical Variation',
      "most_played:white:Queen's Gambit Declined",
      'most_played:black:Caro-Kann Defense: Advance Variation',
      'most_played:black:Slav Defense',
      'needs_work:black:Slav Defense',
      "needs_work:white:Queen's Gambit Declined",
      'starter:white:Italian Game',
      "starter:white:Queen's Gambit",
      'starter:white:London System',
      'starter:black:Caro-Kann Defense',
      'starter:black:French Defense',
      "starter:black:Queen's Gambit Declined",
      'starter:black:Slav Defense',
    ]);

    const italian = all[0]!;
    expect(italian).toMatchObject({
      family: 'Italian Game',
      eco: 'C53',
      games: 11,
      score: 5 / 11,
      startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'],
      reason: 'You played this in 11 games as white and scored 45%.',
    });
    expect(all[4]).toMatchObject({
      startSan: ['d4', 'd5', 'c4', 'c6'],
      reason: 'You scored 0% over 3 games with this line, below 45%.',
    });
    const london = all.find((s) => s.name === 'London System');
    expect(london).toMatchObject({ startSan: ['d4', 'd5', 'Bf4'], reason: STARTER_REASON, eco: 'D00' });
    expect(london?.games).toBeUndefined();
    expect(all.find((s) => s.kind === 'starter' && s.name === 'Caro-Kann Defense')?.startSan).toEqual(['e4', 'c6']);
  });

  it('names unnamed lines by their moves and skips starters missing from the catalog', async () => {
    const thin = createCatalogFromRows(OPENING_ROWS.filter((r) => r[1] !== 'French Defense'));
    const d = createDiscovery({ repo, catalog: thin, openings: createOpeningLookup({}), now: () => NOW });
    const all = await d.suggestions();
    expect(all[0]).toMatchObject({ name: 'Unnamed line: 1. e4', family: 'Unknown', startSan: ['e4'] });
    expect(all.some((s) => s.name === 'French Defense')).toBe(false);
    expect(sink.snapshot().some((e) => e.event === 'discovery.starter_missing' && e.level === 'warn')).toBe(true);
  });

  it('formats move lists', () => {
    expect(formatMoves(['e4', 'c6', 'd4'])).toBe('1. e4 c6 2. d4');
  });
});
