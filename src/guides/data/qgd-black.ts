import type { OpeningGuide } from '@/core/types';

export const qgdBlack: OpeningGuide = {
  id: 'qgd-black',
  family: "Queen's Gambit Declined",
  color: 'black',
  startSan: ['d4', 'd5', 'c4', 'e6'],
  summary:
    "Black declines the Queen's Gambit by supporting d5 with ...e6. The position is solid and classical: develop, castle, and solve the one problem piece, the c8 bishop. In the Tartakower line taught here, ...b6 and ...Bb7 give that bishop a long diagonal.",
  goals: [
    'Keep d5 firmly supported with ...e6 and ...Nf6.',
    'Develop quickly and castle short.',
    'Free the c8 bishop with ...b6 and ...Bb7, or with the ...c5 or ...e5 breaks.',
    'Trade pieces to relieve the slight lack of space.',
  ],
  pawnStructure:
    "Black's pawns on d5 and e6 make a strong centre but block the c8 bishop. After trades on d5, Black often gets hanging pawns (c5/d5) or an isolated pawn: both give active piece play in return for a target. Black's freeing breaks are ...c5 and, more rarely, ...e5.",
  plans: [
    'Play ...b6 and ...Bb7, then ...c5 to challenge the centre.',
    'Trade minor pieces with ...Nxd5 or ...Ne4 when White allows it.',
    'Place rooks on c8 and d8 or e8 behind the central pawns.',
    "Against the Exchange (cxd5 exd5): the Carlsbad structure; watch White's minority attack (b4–b5) and play for ...Ne4 or kingside activity.",
  ],
  pitfalls: [
    'Never solving the c8 bishop: it stays a spectator for the whole game.',
    'Taking on c4 (...dxc4) without a plan: White gets a free centre with e4.',
    'Playing ...c5 too early while d5 is attacked several times: the centre can collapse.',
    "Ignoring White's minority attack in the Exchange line until c6 is already weak.",
  ],
  mainLine: [
    { san: 'd4', why: 'White takes the centre.' },
    { san: 'd5', why: 'Black claims an equal share and stops e4.' },
    { san: 'c4', why: "White attacks d5 from the side: the Queen's Gambit." },
    { san: 'e6', why: 'Declines and supports d5 with a pawn, at the cost of blocking the c8 bishop.' },
    { san: 'Nc3', why: 'A second attacker on d5.' },
    { san: 'Nf6', why: 'Defends d5 again and develops.' },
    { san: 'Bg5', why: 'Pins the f6 knight, which defends d5.' },
    { san: 'Be7', why: 'Breaks the pin calmly.' },
    { san: 'e3', why: 'White supports d4 and opens the f1 bishop.' },
    { san: 'O-O', why: 'Black castles early, as planned.' },
    { san: 'Nf3', why: 'White develops the last knight.' },
    { san: 'h6', why: 'Asks the bishop to decide: keep the pin with Bh4 or trade.' },
    { san: 'Bh4', why: 'White keeps the pin.' },
    { san: 'b6', why: 'The Tartakower idea: prepares ...Bb7 so the c8 bishop gets a long diagonal.' },
    { san: 'cxd5', why: 'White releases the tension in the centre.' },
    { san: 'Nxd5', why: 'Recaptures with the knight to offer trades and free the position.' },
    { san: 'Bxe7', why: 'White trades the bishops.' },
    { san: 'Qxe7', why: 'The queen recaptures and stays active.' },
    { san: 'Nxd5', why: 'White trades knights.' },
    { san: 'exd5', why: 'Black recaptures with a pawn: now the c8 bishop has open diagonals.' },
  ],
};
