import type { OpeningGuide } from '@/core/types';

const m = (san: string, why = `Why ${san}.`) => ({ san, why });

export const ITALIAN_WHITE: OpeningGuide = {
  id: 'italian-white',
  family: 'Italian Game',
  color: 'white',
  startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  summary: 'White develops quickly and aims the bishop at f7.',
  goals: ['Control the center', 'Castle early'],
  pawnStructure: 'Open e-file pawns with a later c3 and d4 break.',
  plans: ['c3 and d4'],
  pitfalls: ['Early Ng5 without preparation loses time.'],
  mainLine: [
    m('e4'),
    m('e5'),
    m('Nf3'),
    m('Nc6'),
    m('Bc4', 'The bishop eyes f7, the weakest square in Black\'s camp.'),
    m('Bc5'),
    m('c3'),
    m('Nf6'),
    m('d3'),
  ],
};

export const CARO_KANN_BLACK: OpeningGuide = {
  id: 'caro-kann-black',
  family: 'Caro-Kann Defense',
  color: 'black',
  startSan: ['e4', 'c6'],
  summary: 'Black prepares d5 with a solid pawn chain.',
  goals: ['Challenge e4 with d5'],
  pawnStructure: 'A c6-d5 chain that keeps the light-squared bishop free.',
  plans: ['Develop the bishop before e6'],
  pitfalls: ['Playing e6 before Bf5 locks the bishop in.'],
  mainLine: [m('e4'), m('c6'), m('d4'), m('d5'), m('Nc3'), m('dxe4'), m('Nxe4'), m('Bf5')],
};

/** Contains a checking move, written with "+". */
export const MOSCOW_WHITE: OpeningGuide = {
  id: 'sicilian-moscow-white',
  family: 'Sicilian Defense',
  color: 'white',
  startSan: ['e4', 'c5'],
  summary: 'White sidesteps the Open Sicilian with an early bishop check.',
  goals: ['Trade the light-squared bishop for quick development'],
  pawnStructure: 'White keeps the c3-d4 option open.',
  plans: ['c3 and d4'],
  pitfalls: ['Opening the center too early.'],
  mainLine: [m('e4'), m('c5'), m('Nf3'), m('d6'), m('Bb5+', 'Check, to trade bishops and develop with tempo.')],
};

export const FIXTURE_GUIDES: OpeningGuide[] = [ITALIAN_WHITE, CARO_KANN_BLACK, MOSCOW_WHITE];

export const FIXTURE_FAMILIES = new Set(['Italian Game', 'Caro-Kann Defense', 'Sicilian Defense']);
