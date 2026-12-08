import { DAY_MS, MIN_PATTERN_OCCURRENCES, REPERTOIRE_MAX_MOVES, WINDOW_DAYS } from '@/core/constants';
import type {
  DetectedLine,
  GameRepository,
  OpeningCatalog,
  OpeningLookup,
  OpeningMatch,
  OpeningSuggestion,
  RepertoireDiscovery,
} from '@/core/contracts';
import { isEligible } from '@/core/rules';
import type { Color, Game, MoveEval } from '@/core/types';
import { getLogger } from '@/log';
import { UNKNOWN_FAMILY, openingFamily, resultCounts } from '@/stats';
import {
  START_EPD,
  addEngineWarnings,
  buildTree,
  formatMoves,
  extractEdges,
  mainLine,
  walkGame,
  type Step,
} from './tree';

// Discovery reads imported games to name openings; 'openings' is the closest scope.
const log = getLogger('openings');

const MAX_PLIES = REPERTOIRE_MAX_MOVES * 2;
/** Most played lines suggested per color. */
export const MOST_PLAYED_PER_COLOR = 3;
/** Lines scoring below this (with enough games) are suggested as needing work. */
export const NEEDS_WORK_SCORE = 0.45;
export const STARTER_REASON = 'Commonly recommended for club players: few forcing lines to memorize.';

export interface StarterSpec {
  color: Color;
  /** Display name. */
  name: string;
  /** Exact name in the opening catalog, when it differs from the display name. */
  catalogName?: string;
}

/** Sound, low-theory choices for each side (vs 1.e4 and vs 1.d4 as Black). */
export const STARTERS: readonly StarterSpec[] = [
  { color: 'white', name: 'Italian Game' },
  { color: 'white', name: "Queen's Gambit" },
  // The catalog's plain "London System" is a line against ...g6; 1.d4 d5 2.Bf4 is the usual setup.
  { color: 'white', name: 'London System', catalogName: "Queen's Pawn Game: Accelerated London System" },
  { color: 'black', name: 'Caro-Kann Defense' },
  { color: 'black', name: 'French Defense' },
  { color: 'black', name: "Queen's Gambit Declined" },
  { color: 'black', name: 'Slav Defense' },
];

export interface DiscoveryDeps {
  repo: GameRepository;
  catalog: OpeningCatalog;
  /** The opening lookup, or a loader for it (the bundled one loads lazily). */
  openings: OpeningLookup | (() => Promise<OpeningLookup | undefined>);
  now?: () => number;
}

interface LineInfo {
  line: DetectedLine;
  /** Where a repertoire built from this line would start: the named opening, or the split moves. */
  startSan: string[];
}

const pct = (score: number) => `${Math.round(score * 100)}%`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createDiscovery(deps: DiscoveryDeps): RepertoireDiscovery {
  const { repo, catalog } = deps;
  const now = deps.now ?? Date.now;

  const lookup = async (): Promise<OpeningLookup | undefined> => {
    if (typeof deps.openings !== 'function') return deps.openings;
    try {
      return await deps.openings();
    } catch {
      return undefined; // The loader logs its own failure; lines stay unnamed.
    }
  };

  async function nameOf(san: string[], positions: string[]): Promise<OpeningMatch | undefined> {
    const l = await lookup();
    if (l) return l.match(san);
    // No lookup: the catalog has the same data, keyed by position.
    for (let i = positions.length - 1; i >= 0; i--) {
      const hit = await catalog.byEpd(positions[i]!);
      if (hit) return { eco: hit.eco, name: hit.name, ply: i + 1 };
    }
    return undefined;
  }

  async function eligibleGames(color: Color, at: number): Promise<Game[]> {
    const current = await repo.currentRatings();
    const games = await repo.listGames({ since: at - WINDOW_DAYS * DAY_MS });
    return games.filter((g) => g.playerColor === color && isEligible(g, at, current));
  }

  async function movesByGame(ids: string[]): Promise<Map<string, MoveEval[]>> {
    const out = new Map<string, MoveEval[]>();
    const analyses = await Promise.all(ids.map((id) => repo.getAnalysis(id)));
    for (const a of analyses) if (a?.moves) out.set(a.gameId, a.moves);
    return out;
  }

  async function detect(color: Color): Promise<LineInfo[]> {
    const at = now();
    const games = await eligibleGames(color, at);
    const splitLen = color === 'white' ? 1 : 2;
    const walks = games
      .map((game) => ({ game, steps: walkGame(game.sanMoves, MAX_PLIES) }))
      .filter((w) => w.steps.length >= splitLen);

    // Each line gets its own tree, so transpositions between lines do not mix their counts.
    const groups = new Map<string, { game: Game; steps: Step[] }[]>();
    const firstMoveGames = new Map<string, number>();
    for (const w of walks) {
      const key = w.steps.slice(0, splitLen).map((s) => s.uci).join(' ');
      const group = groups.get(key);
      if (group) group.push(w);
      else groups.set(key, [w]);
      const first = w.steps[0]!.uci;
      firstMoveGames.set(first, (firstMoveGames.get(first) ?? 0) + 1);
    }

    const kept = [...groups.values()].filter((g) => g.length >= MIN_PATTERN_OCCURRENCES);
    const evals = await movesByGame(kept.flatMap((g) => g.map((w) => w.game.id)));
    const out: LineInfo[] = [];
    for (const group of kept) {
      const tree = buildTree(group.map((w) => ({ gameId: w.game.id, steps: w.steps })));
      const edges = extractEdges(tree, color, MAX_PLIES);
      const first = edges.find((e) => e.fromEpd === START_EPD);
      // As Black the line's first move is the opponent's: its share is over all Black games.
      if (first && first.side === 'opponent') first.share = (firstMoveGames.get(first.uci) ?? 0) / walks.length;
      addEngineWarnings(edges, tree, evals);

      const san = mainLine(edges);
      const positions = edges.length ? positionsAlong(san, edges) : [];
      const match = await nameOf(san, positions);
      const family = match ? openingFamily(match.name) : UNKNOWN_FAMILY;
      const line: DetectedLine = {
        color,
        family,
        games: group.length,
        results: resultCounts(group.map((w) => w.game)),
        edges,
      };
      if (match) {
        line.name = match.name;
        line.eco = match.eco;
      }
      const splitSan = group[0]!.steps.slice(0, splitLen).map((s) => s.san);
      out.push({ line, startSan: match && match.ply > splitLen ? san.slice(0, match.ply) : splitSan });
    }
    out.sort((a, b) => b.line.games - a.line.games || a.line.family.localeCompare(b.line.family));
    return out;
  }

  async function detectLogged(color: Color): Promise<LineInfo[]> {
    const done = log.time('discovery.detected', `Detected the openings you play as ${color}.`, { color });
    try {
      const lines = await detect(color);
      done({ lines: lines.length, games: lines.reduce((n, l) => n + l.line.games, 0) });
      return lines;
    } catch (err) {
      log.error('discovery.failed', `Could not detect the openings you play as ${color}.`, { color }, err);
      throw err;
    }
  }

  async function starters(): Promise<OpeningSuggestion[]> {
    const out: OpeningSuggestion[] = [];
    for (const s of STARTERS) {
      const target = (s.catalogName ?? s.name).toLowerCase();
      const hit = (await catalog.search(s.catalogName ?? s.name, 50)).find((e) => e.name.toLowerCase() === target);
      if (!hit) {
        log.warn('discovery.starter_missing', `The opening catalog has no "${s.name}"; it is left out of the suggestions.`, {
          name: s.name,
        });
        continue;
      }
      out.push({
        kind: 'starter',
        color: s.color,
        family: hit.family,
        name: s.name,
        eco: hit.eco,
        startSan: hit.sanMoves,
        reason: STARTER_REASON,
      });
    }
    return out;
  }

  return {
    async detectFromGames(color: Color): Promise<DetectedLine[]> {
      return (await detectLogged(color)).map((l) => l.line);
    },

    async suggestions(): Promise<OpeningSuggestion[]> {
      const lines = [...(await detectLogged('white')), ...(await detectLogged('black'))];
      const toSuggestion = (kind: 'most_played' | 'needs_work', { line, startSan }: LineInfo): OpeningSuggestion => {
        const { games, score } = line.results;
        const reason =
          kind === 'most_played'
            ? `You played this in ${plural(games, 'game')} as ${line.color} and scored ${pct(score)}.`
            : `You scored ${pct(score)} over ${plural(games, 'game')} with this line, below ${pct(NEEDS_WORK_SCORE)}.`;
        const s: OpeningSuggestion = {
          kind,
          color: line.color,
          family: line.family,
          name: line.name ?? `Unnamed line: ${formatMoves(startSan)}`,
          startSan,
          games,
          score,
          reason,
        };
        if (line.eco) s.eco = line.eco;
        return s;
      };
      const mostPlayed = (['white', 'black'] as const).flatMap((c) =>
        lines.filter((l) => l.line.color === c).slice(0, MOST_PLAYED_PER_COLOR).map((l) => toSuggestion('most_played', l)),
      );
      const needsWork = lines
        .filter((l) => l.line.games >= MIN_PATTERN_OCCURRENCES && l.line.results.score < NEEDS_WORK_SCORE)
        .sort((a, b) => a.line.results.score - b.line.results.score || b.line.games - a.line.games)
        .map((l) => toSuggestion('needs_work', l));
      const out = [...mostPlayed, ...needsWork, ...(await starters())];
      log.debug('discovery.suggested', `Prepared ${out.length} opening suggestions.`, {
        mostPlayed: mostPlayed.length,
        needsWork: needsWork.length,
        starters: out.length - mostPlayed.length - needsWork.length,
      });
      return out;
    },
  };
}

/** EPD after each main-line move (for naming through the catalog). */
function positionsAlong(san: string[], edges: DetectedLine['edges']): string[] {
  const out: string[] = [];
  let epd = START_EPD;
  for (const m of san) {
    const e = edges.find((x) => x.fromEpd === epd && x.san === m);
    if (!e) break;
    out.push(e.toEpd);
    epd = e.toEpd;
  }
  return out;
}
