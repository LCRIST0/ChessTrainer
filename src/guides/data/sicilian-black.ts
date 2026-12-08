import type { OpeningGuide } from '@/core/types';

export const sicilianBlack: OpeningGuide = {
  id: 'sicilian-black',
  family: 'Sicilian Defense',
  color: 'black',
  startSan: ['e4', 'c5'],
  summary:
    "The Sicilian fights for d4 from the side instead of copying White. After the usual Open Sicilian, Black trades a wing pawn (c5) for White's centre pawn (d4) and gets two central pawns against one. Positions are unbalanced and sharp. This guide uses the Najdorf (5...a6) with the calm 6.Be2; at club level the ideas matter more than long move orders.",
  goals: [
    "Trade the c-pawn for White's d-pawn: Black gets more central pawns and the half-open c-file.",
    'Control the d5 square, the key point in most Sicilian structures.',
    'Play on the queenside with ...b5, ...Rc8 and pressure along the c-file.',
    'Keep the king safe: castle once development is complete.',
  ],
  pawnStructure:
    'After ...e5 (as in this line) Black has pawns on d6 and e5. The d5 square becomes a hole: if White plants a piece there, Black suffers, so Black fights for it with ...Be6, ...Nf6 and sometimes ...d5. The d6 pawn is backward and must stay protected.',
  plans: [
    'Control d5 with ...Be6 and pieces, then free the position with ...d5 when it works tactically.',
    'Expand on the queenside with ...b5, ...Nbd7 and ...Rc8.',
    'Use the half-open c-file to pressure c2 and c3.',
    'Against 2.c3 (Alapin) or 2.Nc3 (Closed): many club players avoid the Open Sicilian, so know a simple setup against both.',
  ],
  pitfalls: [
    'Letting White put a knight on d5 for free: trade it or control d5 before it lands.',
    'Leaving the d6 pawn without protection after ...e5.',
    'Delaying castling in an open position: Sicilians punish a king in the centre.',
    "Trying to memorize deep theory instead of the ideas: opponents at club level leave the main lines early.",
  ],
  mainLine: [
    { san: 'e4', why: 'White takes the centre.' },
    { san: 'c5', why: 'Fights for d4 from the side and creates an unbalanced position.' },
    { san: 'Nf3', why: 'Develops and prepares d4.' },
    { san: 'd6', why: 'Controls e5, opens the c8 bishop and prepares ...Nf6.' },
    { san: 'd4', why: 'White opens the centre.' },
    { san: 'cxd4', why: "Trades the c-pawn for White's d-pawn: two central pawns against one." },
    { san: 'Nxd4', why: 'White recaptures with the knight, which is well placed but can be attacked.' },
    { san: 'Nf6', why: 'Attacks e4 with tempo and develops.' },
    { san: 'Nc3', why: 'Defends e4 and develops.' },
    { san: 'a6', why: 'The Najdorf move: controls b5 (no Nb5 or Bb5) and prepares ...e5 or ...b5.' },
    { san: 'Be2', why: "White's calm choice: develops and prepares to castle." },
    { san: 'e5', why: 'Kicks the d4 knight and claims central space; d5 becomes the key square.' },
    { san: 'Nb3', why: 'The knight retreats, keeping an eye on d4 and c5.' },
    { san: 'Be7', why: 'Develops and prepares to castle.' },
    { san: 'O-O', why: 'White castles.' },
    { san: 'O-O', why: 'Black castles before the position opens.' },
    { san: 'Be3', why: 'Develops and controls b6 and c5.' },
    { san: 'Be6', why: 'The bishop controls d5, the most important square in this structure.' },
  ],
};
