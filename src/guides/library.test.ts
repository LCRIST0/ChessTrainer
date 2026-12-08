import { Chess } from 'chess.js';
import type { OpeningGuide, Repertoire } from '@/core/types';
import { MemorySink, configureLogging, resetLogging } from '@/log';
import { epdOf } from '@/import/openings';
import { createGuideLibrary } from './library';
import { FIXTURE_GUIDES } from './__fixtures__/guides';

const epdAfter = (...san: string[]): string => {
  const chess = new Chess();
  for (const s of san) chess.move(s);
  return epdOf(chess);
};

const rep = (name: string, color: 'white' | 'black', startSan: string[]): Repertoire => ({
  id: 'r1',
  name,
  color,
  startSan,
  source: 'custom',
  createdAt: 0,
  updatedAt: 0,
});

describe('guide library', () => {
  let memory: MemorySink;
  beforeEach(() => {
    resetLogging();
    memory = new MemorySink();
    configureLogging({ sinks: [memory] });
  });
  afterEach(() => resetLogging());

  const library = (guides: OpeningGuide[] = FIXTURE_GUIDES) => createGuideLibrary({ load: async () => guides });

  it('loads once, caches, and logs guides.loaded', async () => {
    const load = vi.fn(async () => FIXTURE_GUIDES);
    const lib = createGuideLibrary({ load });
    expect((await lib.list()).map((g) => g.id)).toEqual(['italian-white', 'caro-kann-black', 'sicilian-moscow-white']);
    expect((await lib.get('caro-kann-black'))?.family).toBe('Caro-Kann Defense');
    expect(await lib.get('nope')).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
    const loaded = memory.snapshot().find((e) => e.event === 'guides.loaded');
    expect(loaded?.level).toBe('info');
    expect(loaded?.data).toMatchObject({ count: 3 });
    expect(typeof loaded?.data?.ms).toBe('number');
  });

  it('logs guides.load_failed and retries on the next call', async () => {
    const load = vi.fn<() => Promise<OpeningGuide[]>>().mockRejectedValueOnce(new Error('chunk failed')).mockResolvedValue(FIXTURE_GUIDES);
    const lib = createGuideLibrary({ load });
    await expect(lib.list()).rejects.toThrow('chunk failed');
    const failed = memory.snapshot().find((e) => e.event === 'guides.load_failed');
    expect(failed?.level).toBe('error');
    expect(failed?.error?.message).toBe('chunk failed');
    expect(await lib.list()).toHaveLength(3);
  });

  it('loads the bundled guides by default', async () => {
    expect(Array.isArray(await createGuideLibrary().list())).toBe(true);
  });

  describe('explain', () => {
    it('returns the why of a main-line move', async () => {
      expect(await library().explain(epdAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Bc4')).toEqual({
        why: "The bishop eyes f7, the weakest square in Black's camp.",
        guideId: 'italian-white',
      });
    });

    it('misses a move the guide does not play, an unknown position, and illegal input', async () => {
      const lib = library();
      expect(await lib.explain(epdAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Bb5')).toBeUndefined();
      expect(await lib.explain(epdAfter('a4'), 'e5')).toBeUndefined();
      expect(await lib.explain(epdAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Qh5xf7')).toBeUndefined();
      expect(await lib.explain('not a fen', 'e4')).toBeUndefined();
    });

    it('finds the move after a transposition', async () => {
      const transposed = epdAfter('Nf3', 'Nc6', 'e4', 'e5');
      expect(transposed).toBe(epdAfter('e4', 'e5', 'Nf3', 'Nc6'));
      expect((await library().explain(transposed, 'Bc4'))?.guideId).toBe('italian-white');
    });

    it('matches SAN written with or without a check sign', async () => {
      const lib = library();
      const pos = epdAfter('e4', 'c5', 'Nf3', 'd6');
      expect((await lib.explain(pos, 'Bb5'))?.why).toBe('Check, to trade bishops and develop with tempo.');
      expect((await lib.explain(pos, 'Bb5+'))?.guideId).toBe('sicilian-moscow-white');
      expect((await lib.explain(epdAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Bc4+'))?.guideId).toBe('italian-white');
    });

    it('accepts a full FEN and normalizes the en-passant field', async () => {
      const lib = library();
      // After 1.e4 another tool may write "e3" as the en-passant square; chess.js writes "-".
      expect(await lib.explain('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 'c6')).toMatchObject({
        guideId: 'caro-kann-black',
      });
    });
  });

  describe('forRepertoire', () => {
    it('matches by the family in the repertoire name', async () => {
      const guide = await library().forRepertoire(rep('caro-kann defense: Advance Variation', 'black', ['e4', 'c6', 'd4', 'd5', 'e5']));
      expect(guide?.id).toBe('caro-kann-black');
    });

    it('matches by start moves when the name does not help', async () => {
      const lib = library();
      expect((await lib.forRepertoire(rep('My Italian', 'white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'])))?.id).toBe('italian-white');
      // Transposed move order reaching a main-line position at or after the defining move.
      expect((await lib.forRepertoire(rep('Custom', 'white', ['Nf3', 'Nc6', 'e4', 'e5', 'Bc4'])))?.id).toBe('italian-white');
    });

    it('falls back to a guide that starts deeper than the repertoire, preferring the closest', async () => {
      const guide = await library().forRepertoire(rep("King's Pawn stuff", 'white', ['e4']));
      expect(guide?.id).toBe('sicilian-moscow-white');
    });

    it('prefers a start-move match over the deeper fallback', async () => {
      const guide = await library().forRepertoire(rep('Something', 'white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']));
      expect(guide?.id).toBe('italian-white');
    });

    it('returns undefined on a color mismatch or no match', async () => {
      const lib = library();
      expect(await lib.forRepertoire(rep('Caro-Kann Defense', 'white', ['e4', 'c6']))).toBeUndefined();
      expect(await lib.forRepertoire(rep('London System', 'white', ['d4', 'd5', 'Bf4']))).toBeUndefined();
      expect(await lib.forRepertoire(rep('Unnamed', 'white', []))).toBeUndefined();
    });
  });
});
