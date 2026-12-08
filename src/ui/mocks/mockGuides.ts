// Two hand-written opening guides for demo mode and UI tests, in the same
// shape as the bundled guides the lead maintains in src/guides/data.

import type { OpeningGuide } from '@/core/types';

const line = (moves: [san: string, why: string][]) => moves.map(([san, why]) => ({ san, why }));

export const CARO_KANN_GUIDE: OpeningGuide = {
  id: 'caro-kann-black',
  family: 'Caro-Kann Defense',
  color: 'black',
  startSan: ['e4', 'c6'],
  summary:
    'The Caro-Kann is a solid answer to 1.e4. Black prepares …d5 with …c6, so the center holds and the light-squared bishop can come out before …e6 locks it in. Against the Advance Variation (3.e5) Black develops the bishop to f5, builds a firm pawn chain and counterattacks the base of White’s center with …c5.',
  goals: [
    'Get the light-squared bishop out (…Bf5) before closing the center with …e6.',
    'Undermine White’s pawn chain at its base with …c5, backed by …Nc6 and …Qb6.',
    'Finish development, castle short and reach a sound middlegame with no structural weaknesses.',
  ],
  pawnStructure:
    'After 3.e5 White has more space on the kingside, and Black’s pawns on c6, d5 and e6 (c5 later) form a solid chain. White’s d4–e5 chain points at Black’s kingside, so White attacks there; Black hits the base of the chain at d4 with …c5, and the head at e5 with …Nd7 and sometimes …f6. Once the c-pawns are traded, the d4 square and the open c-file are what the middlegame is about.',
  plans: [
    'Play …c5 early, then …Nc6 and …Qb6 to pile up on d4 and b2.',
    'Develop …Nd7 and …Ne7 (heading for c6 or f5), then …Be7 and castle short.',
    'If White pushes g4, retreat the bishop to g6 and answer h4 with …h5 or …h6 so it is never trapped.',
    'Trade on d4 when White cannot recapture comfortably, then use d5 and f5 for your pieces.',
  ],
  pitfalls: [
    'Playing …e6 before …Bf5: the bishop is shut in behind its own pawns and the point of the Caro-Kann is lost.',
    'Developing the king’s knight to f6: the e5-pawn controls f6, so in this line the knight belongs on e7 or d7.',
    'Grabbing the b2-pawn with …Qb6xb2 before development is finished: the queen gets chased and Black falls far behind.',
    'Delaying …c5 for too long: White consolidates the extra space and Black stays cramped.',
  ],
  mainLine: line([
    ['e4', 'White takes the center and opens lines for the queen and the light-squared bishop.'],
    ['c6', 'Prepares …d5 so that, after exd5, Black recaptures with the c-pawn and keeps a pawn in the center. Unlike in the French, the c8-bishop is not shut in.'],
    ['d4', 'White builds the classical pawn center with pawns on e4 and d4.'],
    ['d5', 'The point of 1…c6: Black challenges e4 at once, with the c6-pawn ready to back up d5.'],
    ['e5', 'The Advance Variation: White gains space and takes the f6 square away from Black’s knight.'],
    ['Bf5', 'The bishop comes out before …e6 closes it in. This is the main reason to play the Caro-Kann rather than the French.'],
    ['Nf3', 'Calm development that supports d4 and e5; White prepares Be2 and castling (the Short System).'],
    ['e6', 'Builds the c6–d5–e6 chain and opens the f8-bishop. Now …e6 costs nothing, because the light-squared bishop is already outside.'],
    ['Be2', 'Prepares to castle and keeps the bishop away from an exchange with Black’s f5-bishop.'],
    ['c5', 'The key break: Black attacks White’s chain at its base, d4, with the bishop already active.'],
    ['Be3', 'Defends d4 a second time and keeps the tension; dxc5 stays available when it suits White.'],
    ['Nd7', 'Adds pressure on e5 and is ready to recapture on c5 if White takes.'],
    ['O-O', 'White puts the king safe before the center opens.'],
    ['Ne7', 'The knight cannot use f6 because of the e5-pawn, so it goes to e7, heading for c6 to pile up on d4, or f5 to hit e3 and d4.'],
    ['c4', 'White strikes at d5 to open the position while Black’s king is still in the center.'],
    ['dxc4', 'Black releases the tension: d5 becomes a square for Black’s pieces, and White needs time to win the c4-pawn back.'],
  ]),
};

export const ITALIAN_GUIDE: OpeningGuide = {
  id: 'italian-white',
  family: 'Italian Game',
  color: 'white',
  startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  summary:
    'The Italian Game develops the bishop to c4, aiming at f7. In the Giuoco Pianissimo White plays c3 and d3, builds a compact center slowly, and prepares d4 and a kingside attack once every piece is out. There are few forcing lines, so plans matter more than memorized moves.',
  goals: [
    'Develop fast, castle, and keep the c4-bishop pressing on f7.',
    'Prepare d4 with c3, and open the center only when your pieces are ready.',
    'Bring the b1-knight to the kingside through d2 and f1 to g3, then build a slow attack.',
  ],
  pawnStructure:
    'White’s pawns on c3, d3 and e4 form a compact center that can grow into a broad one with d3–d4. Black usually mirrors it with …d6 and …e5. Neither side has weaknesses, so the game turns on piece play: whoever times the central break better (d4 for White, …d5 for Black) takes the initiative.',
  plans: [
    'Re1, then Nbd2–f1–g3 (or e3) to support the center and eye f5 and h5.',
    'Play a4 to gain queenside space and keep the bishop safe on a2.',
    'Play h3 before d4 so …Bg4 cannot pin the f3-knight.',
    'When everything is developed, break with d3–d4 to open the center against Black’s king.',
  ],
  pitfalls: [
    'An early Ng5 without preparation: after …d5 or …O-O the knight just stands badly and White loses time.',
    'Allowing a …Bg4 pin without h3: after …Bxf3 the pawns in front of White’s king are damaged.',
    'Pushing d4 too early: after …exd4 cxd4 Bb4+ White’s center can become a target instead of a strength.',
    'Leaving the bishop on c4 where …Na5 or …d5 can hit it with tempo.',
  ],
  mainLine: line([
    ['e4', 'Takes the center and frees the queen and the light-squared bishop.'],
    ['e5', 'Black claims an equal share of the center.'],
    ['Nf3', 'Develops with tempo: the knight attacks the e5-pawn.'],
    ['Nc6', 'Defends e5 while developing a piece.'],
    ['Bc4', 'The Italian bishop aims at f7, the weakest point in Black’s camp, defended only by the king.'],
    ['Bc5', 'Black mirrors the idea: the bishop aims at f2.'],
    ['c3', 'Prepares d4 to build a broad center, and makes room for the bishop to retreat to c2 later.'],
    ['Nf6', 'Develops and attacks e4, so White has to decide how to protect it.'],
    ['d3', 'The Pianissimo: White protects e4 calmly and keeps d4 in reserve for a better moment.'],
    ['d6', 'Black also supports e5 and opens the c8-bishop.'],
    ['O-O', 'King safety first; the rook gets ready to join the center.'],
    ['O-O', 'Black does the same.'],
    ['Re1', 'The rook supports e4 and prepares d4 or the knight trip Nbd2–f1–g3.'],
    ['a6', 'Makes room for …Ba7 so the bishop cannot be hit by d4–d5 or b4, and stops Bb5.'],
    ['Bb3', 'Steps away from a …Na5 or …d5 hit while staying on the a2–g8 diagonal toward f7.'],
    ['Ba7', 'The bishop keeps aiming at f2 and stays safe from pawn hits on b4 or d4.'],
  ]),
};

export const MOCK_GUIDES: readonly OpeningGuide[] = [CARO_KANN_GUIDE, ITALIAN_GUIDE];
