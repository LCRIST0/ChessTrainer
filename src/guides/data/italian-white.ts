import type { OpeningGuide } from '@/core/types';

export const italianWhite: OpeningGuide = {
  id: 'italian-white',
  family: 'Italian Game',
  color: 'white',
  startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  summary:
    "The Italian Game develops quickly, castles early and points the bishop at f7, Black's weakest square. White then builds slowly with c3 and d3, keeping the d3–d4 break for the right moment. It rewards sound development more than memorized lines.",
  goals: [
    'Develop the kingside pieces first and castle before the centre opens.',
    "Keep the c4 bishop aimed at f7, which only Black's king defends at the start.",
    'Prepare d4 with c3, so the centre opens when White is ready, not when Black wants.',
    'Bring the b1 knight round to the kingside (d2–f1–g3) in the slow lines.',
  ],
  pawnStructure:
    "After c3 and d3 the centre is solid but closed: pawns on e4/d3 against e5/d6. Nothing happens quickly, so the side that improves its pieces better wins the middlegame. White's lever is d3–d4; Black's is ...d5.",
  plans: [
    "Play h3 to stop ...Bg4 from pinning the f3 knight to the queen.",
    'Regroup with Re1, Nbd2–f1–g3 and Bb3 or Bc2, then look for d4 or a kingside push.',
    "Gain queenside space with a4, which also stops ...b5 from chasing the bishop.",
    'Open the centre with d4 only after castling and with enough pieces ready to use the open lines.',
  ],
  pitfalls: [
    "Taking on f7 (Bxf7+) when it does not win anything concrete: the bishop is gone for one pawn and Black's king is safe on f8 or e7.",
    'Jumping Ng5 early without support: after ...d5 or ...h6 the knight must retreat and White has lost time.',
    'Playing d4 before castling while the e-file can still open against your own king.',
    "Leaving the f3 knight pinned by ...Bg4: the queen gets tied down and the kingside pawns can be damaged.",
  ],
  mainLine: [
    { san: 'e4', why: 'Takes space in the centre and opens lines for the queen and the light-squared bishop.' },
    { san: 'e5', why: 'Black claims an equal share of the centre and opens lines too.' },
    { san: 'Nf3', why: 'Develops with tempo: the knight attacks e5, so Black must spend a move defending it.' },
    { san: 'Nc6', why: 'Defends e5 while developing a piece toward the centre.' },
    { san: 'Bc4', why: "The Italian bishop aims at f7, the square only Black's king protects." },
    { san: 'Bc5', why: 'Black mirrors the idea: the bishop eyes f2 and controls the d4 square.' },
    { san: 'c3', why: 'Prepares d4 to build a big centre and takes the d4 square away from the c6 knight.' },
    { san: 'Nf6', why: 'Develops and attacks e4, forcing White to decide how to protect it.' },
    { san: 'd3', why: 'The calm approach: e4 is protected for good and White keeps the d4 break for later.' },
    { san: 'd6', why: 'Supports e5 and opens the c8 bishop.' },
    { san: 'O-O', why: 'King to safety before the middlegame starts and the rook toward the centre.' },
    { san: 'O-O', why: 'Black castles for the same reasons.' },
    { san: 'Re1', why: 'The rook supports e4 and frees f1 for the knight manoeuvre Nbd2–f1–g3.' },
    { san: 'a6', why: 'Gives the c5 bishop a retreat on a7 if White plays b4 or d4 with tempo.' },
    { san: 'Bb3', why: 'Steps out of reach of ...b5 and ...Na5 while keeping the pressure on f7.' },
  ],
};
