import { MemorySink, configureLogging, resetLogging } from '@/log';
import { buildOpeningData, createOpeningLookup, loadDefaultOpeningLookup } from './openings';

const data = buildOpeningData([
  { eco: 'B00', name: "King's Pawn Game", moves: '1. e4' },
  { eco: 'C60', name: 'Ruy Lopez', moves: '1. e4 e5 2. Nf3 Nc6 3. Bb5' },
  { eco: 'D06', name: "Queen's Gambit", moves: '1. d4 d5 2. c4' },
  { eco: 'D35', name: "Queen's Gambit Declined: Normal Defense", moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'] },
]);
const lookup = createOpeningLookup(data);

describe('createOpeningLookup', () => {
  it('returns the deepest named position, even if the game continues past it', () => {
    expect(lookup.match(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'])).toEqual({
      eco: 'C60',
      name: 'Ruy Lopez',
      ply: 5,
    });
    expect(lookup.match(['e4', 'c5'])).toEqual({ eco: 'B00', name: "King's Pawn Game", ply: 1 });
  });

  it('resolves transpositions because the key is the position', () => {
    // Different move order, same position as the D35 reference line.
    expect(lookup.match(['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'd5', 'Bg5'])).toEqual({
      eco: 'D35',
      name: "Queen's Gambit Declined: Normal Defense",
      ply: 6,
    });
  });

  it('returns undefined when nothing matches, and on empty input', () => {
    expect(lookup.match(['Nf3', 'd5'])).toBeUndefined();
    expect(lookup.match([])).toBeUndefined();
  });

  it('stops at an illegal move and keeps the earlier match', () => {
    expect(lookup.match(['e4', 'Ke2??', 'Bb5'])).toEqual({ eco: 'B00', name: "King's Pawn Game", ply: 1 });
  });

  it('stops scanning after 40 plies', () => {
    const shuffle = (cycles: number) =>
      Array.from({ length: cycles }, () => ['Nf3', 'Nf6', 'Ng1', 'Ng8']).flat();
    // Knight shuffles return to the start, so "e4" reproduces the B00 position.
    expect(lookup.match([...shuffle(9), 'e4'])).toMatchObject({ eco: 'B00', ply: 37 });
    expect(lookup.match([...shuffle(10), 'e4'])).toBeUndefined();
  });
});

describe('bundled openings data (smoke)', () => {
  afterEach(() => resetLogging());

  it('loads lazily, logs once, and names common openings', async () => {
    resetLogging();
    const sink = new MemorySink();
    configureLogging({ sinks: [sink] });
    const def = await loadDefaultOpeningLookup();
    expect(def.match(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])).toMatchObject({
      eco: 'C70',
      name: expect.stringMatching(/^Ruy Lopez: Morphy Defense/),
      ply: 6,
    });
    expect(def.match(['e4', 'c5'])).toMatchObject({ eco: 'B20', name: 'Sicilian Defense', ply: 2 });
    expect(await loadDefaultOpeningLookup()).toBe(def); // cached
    const loaded = sink.snapshot().filter((e) => e.event === 'openings.loaded');
    expect(loaded).toEqual([
      expect.objectContaining({
        level: 'info',
        scope: 'openings',
        data: { positions: expect.any(Number), ms: expect.any(Number) },
      }),
    ]);
    expect(loaded[0]?.data?.positions).toBeGreaterThan(1000);
  });
});
