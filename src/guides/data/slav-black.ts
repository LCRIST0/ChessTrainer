import type { OpeningGuide } from '@/core/types';

export const slavBlack: OpeningGuide = {
  id: 'slav-black',
  family: 'Slav Defense',
  color: 'black',
  startSan: ['d4', 'd5', 'c4', 'c6'],
  summary:
    "The Slav supports d5 with ...c6 instead of ...e6, so the c8 bishop is not locked in. Black often takes on c4 and develops the bishop to f5 before playing ...e6. The result is a solid version of the Queen's Gambit with all Black's pieces active.",
  goals: [
    'Support d5 with ...c6, keeping the c8 bishop free.',
    'Develop the c8 bishop to f5 or g4 before playing ...e6.',
    'Fight for the e4 square so White cannot get the ideal centre.',
    'Complete development and castle short.',
  ],
  pawnStructure:
    "After ...dxc4 and ...e6, Black's pawns sit on c6 and e6: solid, with no weak squares, but with less space in the centre. White aims for e4; Black's breaks are ...c5 and ...e5 once the pieces are developed.",
  plans: [
    'Pin the c3 knight with ...Bb4 to stop e4.',
    'Play ...Nbd7, ...Qe7 and ...e5 or ...c5 to free the position.',
    'Keep the f5 bishop: retreat it to g6 if White attacks it with Nh4.',
    'Against the Exchange Slav (cxd5 cxd5): symmetrical; develop actively and fight for the c-file.',
  ],
  pitfalls: [
    'Holding on to the c4 pawn with ...b5 after White plays a4: the queenside pawns get weak.',
    'Playing ...e6 before ...Bf5: the bishop is locked in and the point of the Slav is lost.',
    "Letting White play e4 for free: control e4 with ...Bf5, ...Nf6 and ...Bb4.",
    'Copying White forever in the Exchange Slav: at some point Black must create a plan of their own.',
  ],
  mainLine: [
    { san: 'd4', why: 'White takes the centre.' },
    { san: 'd5', why: 'Black claims an equal share and stops e4.' },
    { san: 'c4', why: "White attacks d5 from the side: the Queen's Gambit." },
    { san: 'c6', why: 'Supports d5 with a pawn without blocking the c8 bishop.' },
    { san: 'Nf3', why: 'White develops and controls e5.' },
    { san: 'Nf6', why: 'Black develops and defends d5.' },
    { san: 'Nc3', why: 'A second attacker on d5.' },
    { san: 'dxc4', why: 'Takes the pawn now: White will need a move (a4) to stop ...b5 holding it.' },
    { san: 'a4', why: 'Stops ...b5, so Black cannot keep the extra pawn.' },
    { san: 'Bf5', why: 'The point of the Slav: the bishop develops before ...e6 closes its diagonal.' },
    { san: 'e3', why: 'White opens the f1 bishop to win back the c4 pawn.' },
    { san: 'e6', why: 'Now ...e6 is fine: the bishop is already outside the pawn chain.' },
    { san: 'Bxc4', why: 'White wins the pawn back with development.' },
    { san: 'Bb4', why: 'Pins the c3 knight and makes e4 harder to play.' },
    { san: 'O-O', why: 'White castles.' },
    { san: 'O-O', why: 'Black castles too: development is complete and the position is balanced.' },
  ],
};
