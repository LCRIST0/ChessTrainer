import type { OpeningGuide } from '@/core/types';

export const frenchBlack: OpeningGuide = {
  id: 'french-black',
  family: 'French Defense',
  color: 'black',
  startSan: ['e4', 'e6'],
  summary:
    "The French prepares ...d5 with ...e6, building a pawn chain e6–d5. When White pushes e5, the centre locks and Black attacks the base of White's chain with ...c5 (and later ...f6). The price is the c8 bishop, which stays behind the pawns: managing it is the French player's main task.",
  goals: [
    'Challenge e4 with ...d5, supported by e6.',
    "If White plays e5, attack the base of the chain (d4) with ...c5 and pieces (...Nc6, ...Qb6).",
    'Prepare ...f6 to break the head of the chain at e5 when the pieces are ready.',
    'Find a role for the c8 bishop: ...b6 and ...Ba6 to trade it, or keep it to defend.',
  ],
  pawnStructure:
    "With e5 on the board, White has more space on the kingside and Black on the queenside. The pawn chains point at the kings: White attacks on the kingside, Black on the queenside and in the centre. Black's pieces aim at d4; White tries to keep it with c3, Nf3 and Be3.",
  plans: [
    'Pile up on d4: ...c5, ...Nc6, ...Qb6 and sometimes ...cxd4 followed by ...Bc5.',
    "Break with ...f6 to open the f-file once the king is safe.",
    'Against the Advance (3.e5): ...c5, ...Nc6, ...Qb6 and ...Bd7, all aimed at d4 and b2.',
    'Against the Exchange (3.exd5 exd5): the position is symmetrical; develop actively and the bishop on c8 is free.',
  ],
  pitfalls: [
    'Playing ...Nc6 before ...c5: the knight blocks the c-pawn, your main break.',
    "Castling short and then doing nothing while White plays f4–f5: the kingside attack comes fast.",
    'Forgetting the c8 bishop for the whole game: plan ...b6 and ...Ba6, or ...Bd7–e8–h5.',
    "Taking on e5 with ...f6 too early, opening lines toward your own king while your pieces are not ready.",
  ],
  mainLine: [
    { san: 'e4', why: 'White takes the centre.' },
    { san: 'e6', why: 'Prepares ...d5 so it is supported by a pawn.' },
    { san: 'd4', why: 'White builds the ideal centre.' },
    { san: 'd5', why: 'Challenges e4 at once.' },
    { san: 'Nc3', why: 'Defends e4 with a piece.' },
    { san: 'Nf6', why: 'Attacks e4 a second time and develops.' },
    { san: 'e5', why: 'White gains space and kicks the knight, locking the centre.' },
    { san: 'Nfd7', why: 'The knight retreats to d7, where it supports ...c5 and ...f6.' },
    { san: 'f4', why: 'White supports e5 with a second pawn and gains kingside space.' },
    { san: 'c5', why: "The French break: attacks d4, the base of White's pawn chain." },
    { san: 'Nf3', why: 'Defends d4 and develops.' },
    { san: 'Nc6', why: 'Adds pressure on d4 (now ...Nc6 is fine because ...c5 is already played).' },
    { san: 'Be3', why: 'Defends d4 a third time.' },
    { san: 'cxd4', why: 'Trades the c-pawn to open the c-file and lure a white piece to d4.' },
    { san: 'Nxd4', why: 'White recaptures with the knight, keeping control of the centre.' },
    { san: 'Bc5', why: "The bishop attacks the d4 knight and offers to trade White's key defender." },
  ],
};
