import type { OpeningGuide } from '@/core/types';
import { GUIDES } from './data';
import { checkGuides, familiesOf, validateGuides } from './validate';
import { CARO_KANN_BLACK, FIXTURE_FAMILIES, FIXTURE_GUIDES, ITALIAN_WHITE } from './__fixtures__/guides';

const check = (...guides: OpeningGuide[]) => checkGuides(guides, FIXTURE_FAMILIES);

describe('validateGuides', () => {
  it('accepts the fixture guides', () => {
    expect(check(...FIXTURE_GUIDES)).toEqual([]);
  });

  it('accepts the bundled guides against the bundled opening catalog', async () => {
    expect(await validateGuides(GUIDES)).toEqual([]);
  });

  it('knows the bundled catalog families', async () => {
    // Guards against an empty families set, which would make the test above meaningless.
    const problems = await validateGuides([{ ...ITALIAN_WHITE, family: 'Nonexistent Opening' }]);
    expect(problems).toEqual([expect.stringContaining('"Nonexistent Opening" is not in the opening catalog')]);
    expect(await validateGuides([ITALIAN_WHITE, CARO_KANN_BLACK])).toEqual([]);
  });

  it('catches an illegal move', () => {
    const bad = { ...CARO_KANN_BLACK, mainLine: [...CARO_KANN_BLACK.mainLine.slice(0, 4), { san: 'Nc4', why: 'x' }] };
    expect(check(bad)).toEqual(['Guide "caro-kann-black": move 3. Nc4 is illegal in its position; the line is not checked further.']);
  });

  it('catches startSan that is not a prefix of the main line', () => {
    expect(check({ ...ITALIAN_WHITE, startSan: ['e4', 'e5', 'Bc4'] })).toEqual([
      'Guide "italian-white": startSan (e4 e5 Bc4) is not the start of the main line.',
    ]);
    expect(check({ ...CARO_KANN_BLACK, startSan: CARO_KANN_BLACK.mainLine.map((m) => m.san).concat('Ng3') })).toHaveLength(1);
  });

  it('catches empty fields', () => {
    const empty: OpeningGuide = {
      ...ITALIAN_WHITE,
      summary: ' ',
      pawnStructure: '',
      goals: [],
      plans: ['ok', ''],
      pitfalls: [],
      mainLine: ITALIAN_WHITE.mainLine.map((m, i) => (i === 1 ? { ...m, why: '' } : m)),
    };
    expect(check(empty)).toEqual([
      'Guide "italian-white": summary is empty.',
      'Guide "italian-white": pawnStructure is empty.',
      'Guide "italian-white": goals is empty.',
      'Guide "italian-white": plans item 2 is empty.',
      'Guide "italian-white": pitfalls is empty.',
      'Guide "italian-white": move 1... e5 has no "why".',
    ]);
    expect(check({ ...ITALIAN_WHITE, startSan: [], mainLine: [] })).toEqual(['Guide "italian-white": mainLine is empty.']);
  });

  it('catches a duplicate id', () => {
    expect(check(ITALIAN_WHITE, { ...CARO_KANN_BLACK, id: 'italian-white' })).toEqual([
      'Guide "italian-white": id is used by more than one guide.',
    ]);
  });

  it('catches an unknown family and suggests a case fix', () => {
    expect(check({ ...ITALIAN_WHITE, family: 'Italian Opening' })).toEqual([
      'Guide "italian-white": family "Italian Opening" is not in the opening catalog.',
    ]);
    expect(check({ ...ITALIAN_WHITE, family: 'italian game' })).toEqual([
      'Guide "italian-white": family "italian game" is not in the opening catalog (did you mean "Italian Game"?).',
    ]);
  });

  it('derives families from catalog rows', () => {
    expect(familiesOf([['B12', 'Caro-Kann Defense: Advance Variation', 'e4 c6 d4 d5 e5', 'x'], ['C50', 'Italian Game', 'e4', 'y']])).toEqual(
      new Set(['Caro-Kann Defense', 'Italian Game']),
    );
  });
});
