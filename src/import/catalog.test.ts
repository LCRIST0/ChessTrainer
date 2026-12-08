import { MemorySink, configureLogging, resetLogging } from '@/log';
import { createCatalogFromRows, createOpeningCatalog, familyOf } from './catalog';
import { OPENING_ROWS } from './__fixtures__/openingRows';

const catalog = createCatalogFromRows(OPENING_ROWS);
const names = async (q: string, limit?: number) => (await catalog.search(q, limit)).map((e) => e.name);

describe('opening catalog', () => {
  afterEach(() => resetLogging());

  it('derives the family from the name', () => {
    expect(familyOf('Caro-Kann Defense: Advance Variation')).toBe('Caro-Kann Defense');
    expect(familyOf('Italian Game')).toBe('Italian Game');
  });

  it('ranks exact family matches first, then shorter lines, and dedupes names', async () => {
    expect(await names('caro-kann defense')).toEqual(['Caro-Kann Defense', 'Caro-Kann Defense: Advance Variation']);
    // "French" also appears inside another family's name: the French family comes first.
    expect(await names('FRENCH')).toEqual(['French Defense', 'Horwitz Defense: French Variation']);
    expect(await names("queen's gambit")).toEqual([
      "Queen's Gambit",
      // Same length: alphabetical.
      "Queen's Gambit Accepted",
      "Queen's Gambit Declined",
    ]);
  });

  it('keeps the shortest line for a repeated name', async () => {
    const [entry] = await catalog.search('Caro-Kann Defense', 1);
    expect(entry).toEqual({
      eco: 'B10',
      name: 'Caro-Kann Defense',
      family: 'Caro-Kann Defense',
      sanMoves: ['e4', 'c6'],
      epd: 'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -',
    });
  });

  it('matches ECO codes and multi-word queries, case-insensitively', async () => {
    expect(await names('c50')).toEqual(['Italian Game']);
    expect(await names('caro advance')).toEqual(['Caro-Kann Defense: Advance Variation']);
    expect(await names('london')).toEqual(['London System', "Queen's Pawn Game: Accelerated London System"]);
    expect(await names('  ')).toEqual([]);
    expect(await names('zzz')).toEqual([]);
    expect(await names('defense', 2)).toHaveLength(2);
  });

  it('finds an opening by position', async () => {
    const [qgd] = await catalog.search("Queen's Gambit Declined", 1);
    expect(await catalog.byEpd(qgd!.epd)).toMatchObject({ name: "Queen's Gambit Declined", sanMoves: ['d4', 'd5', 'c4', 'e6'] });
    expect(await catalog.byEpd('8/8/8/8/8/8/8/8 w - -')).toBeUndefined();
  });

  it('loads its data lazily, once, and retries after a failed load', async () => {
    resetLogging();
    const sink = new MemorySink();
    configureLogging({ sinks: [sink] });
    let calls = 0;
    const lazy = createOpeningCatalog(async () => {
      calls++;
      if (calls === 1) throw new Error('chunk failed');
      return OPENING_ROWS;
    });
    expect(calls).toBe(0);
    await expect(lazy.search('italian')).rejects.toThrow('chunk failed');
    expect((await lazy.search('italian')).map((e) => e.name)).toEqual(['Italian Game', 'Italian Game: Classical Variation']);
    await lazy.byEpd('x');
    expect(calls).toBe(2);
    const events = sink.snapshot().map((e) => `${e.level}:${e.event}`);
    expect(events).toEqual(['error:catalog.load_failed', 'info:catalog.loaded']);
  });

  it('bundled data: carries SAN moves and names the common openings (smoke)', async () => {
    const bundled = createOpeningCatalog();
    const [italian] = await bundled.search('Italian Game', 1);
    expect(italian).toMatchObject({ eco: 'C50', name: 'Italian Game', sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] });
    expect(await bundled.byEpd(italian!.epd)).toEqual(italian);
    const london = await bundled.search("Queen's Pawn Game: Accelerated London System", 5);
    expect(london[0]?.sanMoves).toEqual(['d4', 'd5', 'Bf4']);
    expect((await bundled.search('sicilian', 500)).length).toBeGreaterThan(50);
  });
});
