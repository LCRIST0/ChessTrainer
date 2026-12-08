import type { OpeningGuide } from '@/core/types';

export const londonWhite: OpeningGuide = {
  id: 'london-white',
  family: 'London System',
  color: 'white',
  startSan: ['d4', 'd5', 'Bf4'],
  summary:
    'The London System is a setup more than a line: d4, Bf4, e3, c3, Nf3, Nbd2 and Bd3 in almost every game. The dark-squared bishop goes out before e3 locks it in. Little theory, a solid centre and a ready-made kingside plan make it popular at club level.',
  goals: [
    'Develop the c1 bishop to f4 before playing e3.',
    'Build the pawn triangle c3–d4–e3 so d4 can never be lost.',
    'Castle short, then attack the kingside with Ne5, f4 and the queen.',
    'React to ...c5 calmly: keep d4 supported with c3 and e3.',
  ],
  pawnStructure:
    "White's pawns stand on c3, d4 and e3, a solid triangle that is hard to attack. Black usually answers with ...d5, ...e6 and ...c5. If Black takes on d4, recapture with the e- or c-pawn depending on which keeps your pieces active; the e4 break is White's main way to open the centre.",
  plans: [
    'Put a knight on e5, support it with f4, then bring the queen to f3 or h5 for a kingside attack.',
    'When the c8 bishop leaves, Qb3 can pressure b7.',
    'Prepare e4 with Nbd2 and Qe2 to open the centre when Black castles early.',
    'Keep the f4 bishop: retreat it to g3 if Black offers trades with ...Bd6, so hxg3 opens the h-file if Black takes.',
  ],
  pitfalls: [
    "Ignoring ...Qb6 hitting b2: answer with Qb3 or Qc2 rather than losing the pawn.",
    'Allowing ...Nh5 to trade or trap the f4 bishop: keep a retreat ready (h3 or Bg3).',
    'Playing the moves on autopilot: if Black copies with ...Bf5, the usual plan changes and Qb3 becomes strong.',
    'Castling too late after opening the centre with e4.',
  ],
  mainLine: [
    { san: 'd4', why: 'Takes the centre with a pawn already protected by the queen.' },
    { san: 'd5', why: 'Black claims an equal share of the centre.' },
    { san: 'Bf4', why: 'The London idea: the bishop goes out before e3 blocks its diagonal.' },
    { san: 'Nf6', why: 'Black develops and controls e4.' },
    { san: 'e3', why: 'Supports d4 and opens the f1 bishop; the c1 bishop is already outside the chain.' },
    { san: 'c5', why: 'The most direct reply: Black attacks d4 at once.' },
    { san: 'c3', why: 'Completes the c3–d4–e3 triangle so d4 stays supported by a pawn.' },
    { san: 'Nc6', why: 'Adds a second attacker on d4.' },
    { san: 'Nd2', why: 'The knight goes to d2 to support e4 later and keep c3 protected.' },
    { san: 'e6', why: 'Supports d5 and opens the f8 bishop.' },
    { san: 'Ngf3', why: 'Develops, defends d4 and controls e5 for a later Ne5.' },
    { san: 'Bd6', why: "Black offers to trade White's best bishop." },
    { san: 'Bg3', why: 'Keeps the bishop; if Black takes, hxg3 opens the h-file for White.' },
    { san: 'O-O', why: 'Black castles.' },
    { san: 'Bd3', why: "The bishop takes the b1–h7 diagonal, aiming at Black's king." },
  ],
};
