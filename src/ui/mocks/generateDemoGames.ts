import { Chess } from 'chess.js';
import type { Color, GamePhase, Result, Site, TimeClass } from '@/core/types';
import type { EvalAnchor, GameFixture } from './fixtures';
import { hash, mulberry32, phaseFor } from './buildFixtures';

/**
 * Generator for demoGames.ts: games that fill the demo archive to a realistic
 * size (~80 in the last 90 days), so the dashboard shows patterns instead of a
 * low-confidence banner. Hand-written fixtures stay the reference cases for
 * tests; these only add volume. Results lean on purpose: the demo player does
 * well in the Italian and the Queen's Gambit and struggles in the Sicilian.
 *
 * The output is checked in because playing random legal moves with chess.js
 * takes seconds, too slow for every test file. Regenerate with
 * `REGEN_DEMO=1 npx vitest run src/ui/__tests__/demoGames.test.ts`.
 */

interface OpeningTemplate {
  eco: string;
  name: string;
  moves: string;
  color: Color;
  /** Relative frequency. */
  weight: number;
  win: number;
  draw: number;
}

const TEMPLATES: readonly OpeningTemplate[] = [
  // As White
  { color: 'white', weight: 6, win: 0.62, draw: 0.1, eco: 'C54', name: 'Italian Game: Classical Variation, Giuoco Pianissimo', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3' },
  { color: 'white', weight: 4, win: 0.6, draw: 0.05, eco: 'C55', name: 'Italian Game: Two Knights Defense', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6' },
  { color: 'white', weight: 2, win: 0.55, draw: 0, eco: 'C57', name: 'Italian Game: Two Knights Defense, Fried Liver Attack', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7' },
  { color: 'white', weight: 3, win: 0.45, draw: 0.2, eco: 'C70', name: 'Ruy Lopez: Morphy Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4' },
  { color: 'white', weight: 2, win: 0.35, draw: 0.3, eco: 'C65', name: 'Ruy Lopez: Berlin Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 Nf6' },
  { color: 'white', weight: 4, win: 0.4, draw: 0.1, eco: 'B22', name: 'Sicilian Defense: Alapin Variation', moves: 'e4 c5 c3' },
  { color: 'white', weight: 2, win: 0.45, draw: 0.1, eco: 'B23', name: 'Sicilian Defense: Closed', moves: 'e4 c5 Nc3' },
  { color: 'white', weight: 3, win: 0.3, draw: 0.15, eco: 'B12', name: 'Caro-Kann Defense: Advance Variation', moves: 'e4 c6 d4 d5 e5' },
  { color: 'white', weight: 3, win: 0.5, draw: 0.1, eco: 'C02', name: 'French Defense: Advance Variation', moves: 'e4 e6 d4 d5 e5' },
  { color: 'white', weight: 2, win: 0.6, draw: 0.1, eco: 'B01', name: 'Scandinavian Defense: Main Line', moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5' },
  // As Black
  { color: 'black', weight: 4, win: 0.25, draw: 0.1, eco: 'B90', name: 'Sicilian Defense: Najdorf Variation', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6' },
  { color: 'black', weight: 3, win: 0.3, draw: 0.1, eco: 'B70', name: 'Sicilian Defense: Dragon Variation', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6' },
  { color: 'black', weight: 3, win: 0.35, draw: 0.05, eco: 'B22', name: 'Sicilian Defense: Alapin Variation', moves: 'e4 c5 c3' },
  { color: 'black', weight: 2, win: 0.5, draw: 0.1, eco: 'C45', name: 'Scotch Game', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4' },
  { color: 'black', weight: 3, win: 0.45, draw: 0.15, eco: 'C50', name: 'Italian Game', moves: 'e4 e5 Nf3 Nc6 Bc4' },
  { color: 'black', weight: 5, win: 0.55, draw: 0.2, eco: 'D30', name: "Queen's Gambit Declined", moves: 'd4 d5 c4 e6' },
  { color: 'black', weight: 2, win: 0.5, draw: 0.15, eco: 'D20', name: "Queen's Gambit Accepted", moves: 'd4 d5 c4 dxc4' },
  { color: 'black', weight: 4, win: 0.4, draw: 0.2, eco: 'D02', name: "Queen's Pawn Game: London System", moves: 'd4 d5 Nf3 Nf6 Bf4' },
  { color: 'black', weight: 2, win: 0.45, draw: 0.1, eco: 'A20', name: "English Opening: King's English Variation", moves: 'c4 e5' },
];

const TIME_CLASSES: readonly { timeClass: TimeClass; weight: number; controls: readonly string[] }[] = [
  { timeClass: 'blitz', weight: 45, controls: ['180+2', '300+0', '300+3'] },
  { timeClass: 'rapid', weight: 35, controls: ['600+0', '900+10', '600+5'] },
  { timeClass: 'bullet', weight: 15, controls: ['60+0', '120+1'] },
  { timeClass: 'classical', weight: 5, controls: ['1800+0', '1800+20'] },
];

const NAME_A = ['Brave', 'Silent', 'Rapid', 'Lucky', 'Clever', 'Bold', 'Sneaky', 'Iron', 'Lazy', 'Royal', 'Tactical', 'Quiet'];
const NAME_B = ['Bishop', 'Rook', 'Pawn', 'Knight', 'Queen', 'Castle', 'Gambit', 'Fianchetto', 'Zugzwang', 'Outpost'];

/** In-window games, then a few older ones so "All time" differs from the default. */
const IN_WINDOW = 70;
const OLDER = 10;

function pick<T extends { weight: number }>(items: readonly T[], rand: () => number): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rand() * total;
  for (const item of items) {
    r -= item.weight;
    if (r < 0) return item;
  }
  return items[items.length - 1]!;
}

function choose<T>(items: readonly T[], rand: () => number): T {
  return items[Math.floor(rand() * items.length)]!;
}

/** Plays the opening, then random legal moves (captures preferred, so games reach endgames). */
function playGame(opening: string, totalPlies: number, rand: () => number): { sans: string[]; phases: GamePhase[] } {
  const chess = new Chess();
  const sans: string[] = [];
  const phases: GamePhase[] = [];
  const openingPly = opening.split(' ').length;
  const push = (move: string | { from: string; to: string; promotion?: string }) => {
    sans.push(chess.move(move).san);
    phases.push(phaseFor(chess.fen(), sans.length, openingPly));
  };
  for (const san of opening.split(' ')) push(san);
  while (sans.length < totalPlies) {
    const legal = chess.moves({ verbose: true });
    const captures = legal.filter((m) => m.captured);
    const pool = captures.length > 0 && rand() < 0.55 ? captures : legal;
    // Moving by squares, not SAN: chess.js re-derives every SAN to parse one.
    const { from, to, promotion } = choose(pool, rand);
    push({ from, to, promotion });
    // Keep games unfinished (they "end" by resignation); mate or stalemate gets taken back.
    if (chess.isCheckmate() || chess.isStalemate()) {
      chess.undo();
      sans.pop();
      phases.pop();
      break;
    }
  }
  return { sans, phases };
}

const SLIP_RATE: Record<GamePhase, number> = { opening: 0.15, middlegame: 0.25, endgame: 0.35 };
/** Largest slip per phase, in centipawns above a 30 cp floor. */
const SLIP_CP: Record<GamePhase, number> = { opening: 90, middlegame: 140, endgame: 200 };

/** cp change from the user's point of view, converted to White's view. */
const swing = (color: Color, cpForUser: number) => (color === 'white' ? cpForUser : -cpForUser);

function plyOf(color: Color, phases: GamePhase[], phase: GamePhase, openingPly: number, rand: () => number, mine: boolean) {
  const side: Color = mine ? color : color === 'white' ? 'black' : 'white';
  const candidates = phases
    .map((p, i) => ({ p, ply: i + 1 }))
    .filter(({ p, ply }) => p === phase && ply > openingPly && (ply % 2 === 1 ? 'white' : 'black') === side);
  return candidates.length > 0 ? choose(candidates, rand).ply : undefined;
}

function buildAnchors(
  color: Color,
  result: Result,
  phases: GamePhase[],
  openingPly: number,
  rand: () => number,
): EvalAnchor[] {
  const anchors = new Map<number, EvalAnchor>();
  const add = (phase: GamePhase, mine: boolean, cpForUser: number) => {
    const ply = plyOf(color, phases, phase, openingPly, rand, mine);
    if (ply !== undefined && !anchors.has(ply)) anchors.set(ply, { ply, swing: swing(color, cpForUser) });
  };
  const mistakePhase = (): GamePhase => {
    const r = rand();
    return r < 0.25 ? 'opening' : r < 0.75 ? 'middlegame' : 'endgame';
  };
  if (result === 'loss') add(mistakePhase(), true, -(220 + Math.round(rand() * 250)));
  if (result === 'win') {
    add(mistakePhase(), false, 260 + Math.round(rand() * 250));
    if (rand() < 0.5) add(mistakePhase(), true, -(70 + Math.round(rand() * 60)));
  }
  if (result === 'draw') {
    add(mistakePhase(), true, -150);
    add('middlegame', false, 150);
  }
  // Small slips, more often as the game goes on, so phase accuracies look like
  // a club player's: decent openings, shaky endgames.
  // The opponent slips about as often, which keeps the eval near equal; without
  // that, later phases sit in lost positions where no move costs much.
  phases.forEach((phase, i) => {
    const ply = i + 1;
    const mine = (ply % 2 === 1 ? 'white' : 'black') === color;
    if (ply <= openingPly || anchors.has(ply) || rand() >= SLIP_RATE[phase]) return;
    const cp = 30 + Math.round(rand() * SLIP_CP[phase]);
    anchors.set(ply, { ply, swing: swing(color, mine ? -cp : cp) });
  });
  return [...anchors.values()].sort((a, b) => a.ply - b.ply);
}

function buildOne(index: number): GameFixture {
  const rand = mulberry32(hash(`bulk:${index}`));
  const template = pick(TEMPLATES, rand);
  const tc = pick(TIME_CLASSES, rand);
  const site: Site = rand() < 0.55 ? 'chesscom' : 'lichess';
  const inWindow = index < IN_WINDOW;
  // Spread evenly with jitter; never newer than 2 days so the hand-written games stay on top.
  const daysAgo = inWindow
    ? Math.round((2 + (index / IN_WINDOW) * 85 + rand()) * 10) / 10
    : 95 + Math.round(((index - IN_WINDOW) / OLDER) * 45);
  const r = rand();
  const result: Result = r < template.win ? 'win' : r < template.win + template.draw ? 'draw' : 'loss';
  // Slow climb over time; Lichess ratings run a bit higher than Chess.com.
  const base = site === 'lichess' ? 1540 : 1470;
  const playerRating = Math.round(base - daysAgo * 0.5 + (rand() - 0.5) * 50);
  const opponentRating = Math.round(playerRating + (rand() - 0.5) * 260);
  const openingPly = template.moves.split(' ').length;
  const totalPlies = 34 + Math.floor(rand() * 50);
  const { sans, phases } = playGame(template.moves, totalPlies, rand);
  const siteGameId = site === 'lichess' ? `dm${String(index).padStart(3, '0')}${hash(`id${index}`).toString(36).slice(0, 3)}` : String(98_766_000 + index);
  return {
    site,
    siteGameId,
    daysAgo,
    timeClass: tc.timeClass,
    timeControl: choose(tc.controls, rand),
    playerColor: template.color,
    result,
    playerRating,
    opponentName: `${choose(NAME_A, rand)}${choose(NAME_B, rand)}${10 + Math.floor(rand() * 90)}`,
    opponentRating,
    eco: template.eco,
    openingName: template.name,
    openingPly,
    moves: sans.join(' '),
    withClocks: tc.timeClass !== 'classical',
    analysis: inWindow ? 'full' : 'summary-only',
    anchors: buildAnchors(template.color, result, phases, openingPly, rand),
  };
}

/** Deterministic: the same seed always yields the same games. */
export function generateDemoGames(): GameFixture[] {
  return Array.from({ length: IN_WINDOW + OLDER }, (_, i) => buildOne(i));
}

/** Source of demoGames.ts. */
export function renderDemoGamesModule(games: readonly GameFixture[]): string {
  return [
    '// Generated by generateDemoGames.ts; do not edit by hand.',
    '// Regenerate: REGEN_DEMO=1 npx vitest run src/ui/__tests__/demoGames.test.ts',
    "import type { GameFixture } from './fixtures';",
    '',
    'export const DEMO_GAMES: readonly GameFixture[] = [',
    ...games.map((g) => `  ${JSON.stringify(g)},`),
    '];',
    '',
  ].join('\n');
}
