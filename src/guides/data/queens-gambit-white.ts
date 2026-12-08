import type { OpeningGuide } from '@/core/types';

export const queensGambitWhite: OpeningGuide = {
  id: 'queens-gambit-white',
  family: "Queen's Gambit",
  color: 'white',
  startSan: ['d4', 'd5', 'c4'],
  summary:
    "White offers the c-pawn to pull Black's d5 pawn away from the centre. It is not a real gambit: if Black takes, White usually wins the pawn back. In the Exchange Variation taught here, White trades on d5 early and gets a clear, repeatable plan: the minority attack on the queenside.",
  goals: [
    "Use c4 to challenge d5 and win central space.",
    "Develop with Nc3, Bg5, e3 and Bd3, then castle.",
    'After cxd5, fix the pawn structure and attack it with b4–b5 (the minority attack).',
    "Keep Black's light-squared bishop (c8) passive as long as possible.",
  ],
  pawnStructure:
    "After cxd5 exd5 you get the Carlsbad structure: Black has pawns on d5 and c6, White on d4 and e3 with the c-file half open. White pushes the b-pawn to b5 to create a weak black pawn on c6 or d5; Black looks for kingside play or the e4 square.",
  plans: [
    'Minority attack: Rab1, b4 and b5, then attack the weak pawn that remains on c6 or d5.',
    'Use the half-open c-file with a rook on c1 to pressure c6.',
    "Place the queen on c2 and bishop on d3 together: they control e4 and aim at h7.",
    'If Black attacks on the kingside, the centre break f3 and e4 is an alternative plan.',
  ],
  pitfalls: [
    "Trading the g5 bishop for the f6 knight without a reason: Black gets the bishop pair for nothing.",
    'Starting b4–b5 before castling: Black can open the centre while your king is still there.',
    "Allowing ...Ne4 with trades: Black's position frees up. Qc2 and Bd3 together stop it.",
    "Forgetting that ...dxc4 is possible on move 2: answer with e3 and Bxc4 to win the pawn back.",
  ],
  mainLine: [
    { san: 'd4', why: 'Takes the centre with a pawn already protected by the queen.' },
    { san: 'd5', why: 'Black stops e4 and claims an equal share of the centre.' },
    { san: 'c4', why: "The gambit: attacks d5 from the side to pull it away from the centre." },
    { san: 'e6', why: 'Declines: keeps d5 solid, but the c8 bishop is now locked in behind e6.' },
    { san: 'Nc3', why: 'Adds a second attacker on d5 and develops toward the centre.' },
    { san: 'Nf6', why: 'Defends d5 again and develops.' },
    { san: 'cxd5', why: 'The Exchange Variation: fixes the pawn structure so White gets a clear plan.' },
    { san: 'exd5', why: 'Recaptures toward the centre and opens the diagonal of the c8 bishop.' },
    { san: 'Bg5', why: 'Pins the f6 knight, which defends d5, and develops actively.' },
    { san: 'c6', why: 'Supports d5 with a pawn so the pin matters less.' },
    { san: 'e3', why: 'Supports d4 and opens the way for the f1 bishop.' },
    { san: 'Be7', why: 'Breaks the pin so the f6 knight is free again.' },
    { san: 'Bd3', why: 'The bishop takes its best diagonal, aiming at h7.' },
    { san: 'Nbd7', why: 'Develops and keeps the option of ...Nf8–g6 to defend the king.' },
    { san: 'Qc2', why: 'Lines up with the bishop toward h7 and controls e4, stopping ...Ne4.' },
    { san: 'O-O', why: 'Black brings the king to safety.' },
    { san: 'Nf3', why: 'Develops the last minor piece and controls e5.' },
    { san: 'Re8', why: 'The rook takes the half-open e-file and supports ...Ne4 later.' },
    { san: 'O-O', why: 'White castles before starting the queenside plan.' },
    { san: 'Nf8', why: 'A typical regroup: the knight heads for g6 or e6 to defend the king.' },
    { san: 'Rab1', why: 'Prepares b4 and b5: the minority attack begins.' },
  ],
};
