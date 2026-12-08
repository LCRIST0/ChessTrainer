import type { OpeningGuide } from '@/core/types';

export const caroKannBlack: OpeningGuide = {
  id: 'caro-kann-black',
  family: 'Caro-Kann Defense',
  color: 'black',
  startSan: ['e4', 'c6'],
  summary:
    "The Caro-Kann prepares ...d5 with the c-pawn's support. Unlike the French, Black's light-squared bishop gets out before ...e6 closes its diagonal. The result is a very solid position with few weaknesses and a clear plan: develop, trade White's attacking pieces, then strike with ...c5 or ...e5.",
  goals: [
    'Challenge e4 at once with ...d5, backed by the c6 pawn.',
    'Develop the c8 bishop to f5 (or g4) before playing ...e6.',
    "Trade White's light-squared bishop, White's best attacking piece against your king.",
    'Finish development, then free the position with ...c5 or ...e5.',
  ],
  pawnStructure:
    "In the Classical line Black has pawns on c6 and e6 against White's d4, with no pawn on the e-file for White. Black's position has no weak squares but less space. White often has an extra pawn on h5 pointing at the kingside, which is why Black frequently castles long.",
  plans: [
    'Play ...Nd7 and ...Ngf6, then ...Qc7 and castle (queenside if White pushed the h-pawn).',
    'Break with ...c5 to attack d4, or ...e5 once the pieces are ready.',
    'Against the Advance (3.e5): play ...Bf5, ...e6 and ...c5, attacking the base of the d4 pawn.',
    "Later, the advanced h5 pawn can become a target for Black's pieces.",
  ],
  pitfalls: [
    'Playing ...e6 before developing the c8 bishop: it is then locked in, and that is the French, not the Caro-Kann.',
    "Leaving the bishop on g6 without ...h6 when White plays h4–h5: the bishop can be trapped.",
    "Staying passive and never playing ...c5 or ...e5: White gets a free hand on the kingside.",
    'Grabbing the b2 pawn with an early ...Qb6 while development is behind: the queen gets chased.',
  ],
  mainLine: [
    { san: 'e4', why: 'White takes the centre.' },
    { san: 'c6', why: 'Prepares ...d5 so that if White takes on d5, Black recaptures with a pawn.' },
    { san: 'd4', why: 'White builds the ideal centre with two pawns.' },
    { san: 'd5', why: 'Challenges e4 at once with support from c6.' },
    { san: 'Nc3', why: 'Defends e4 with a piece and develops.' },
    { san: 'dxe4', why: 'Gives up the centre for now to gain time against the knight.' },
    { san: 'Nxe4', why: 'White recaptures and keeps a strong knight in the centre.' },
    { san: 'Bf5', why: 'The key idea: the bishop develops outside the pawn chain, attacking the e4 knight.' },
    { san: 'Ng3', why: 'The knight steps back while attacking the f5 bishop.' },
    { san: 'Bg6', why: 'Keeps the bishop on its good diagonal.' },
    { san: 'h4', why: 'White threatens h5 to trap or push the bishop back.' },
    { san: 'h6', why: 'Gives the bishop the h7 square, so h5 does not trap it.' },
    { san: 'Nf3', why: 'Develops and prepares Ne5.' },
    { san: 'Nd7', why: 'Prepares ...Ngf6 and controls e5 so the white knight cannot jump there.' },
    { san: 'h5', why: 'Gains space and pushes the bishop back.' },
    { san: 'Bh7', why: 'The bishop keeps the b1–h7 diagonal.' },
    { san: 'Bd3', why: "White offers a trade of the light-squared bishops." },
    { san: 'Bxd3', why: "Black trades: White's best attacking bishop disappears." },
    { san: 'Qxd3', why: 'White recaptures with the queen, now centralised.' },
    { san: 'e6', why: 'Now ...e6 is fine: the bishop is already gone, and the pawn opens the f8 bishop.' },
  ],
};
