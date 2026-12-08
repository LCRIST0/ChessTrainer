// Dashboard statistics: a pure fold over imported games and their analysis
// summaries. All rules for which games count live here so the service stays a
// thin loader and the numbers can be tested without IndexedDB.

import { DAY_MS, LOW_CONFIDENCE_GAMES, MIN_PATTERN_OCCURRENCES, WINDOW_DAYS } from '@/core/constants';
import type {
  DashboardStats,
  OpeningFamilyStat,
  OpeningVariationStat,
  PhaseStat,
  ResultCounts,
  StatsFilter,
} from '@/core/contracts';
import { isEligible, type CurrentRatings } from '@/core/rules';
import type { Color, Game, GamePhase, GameSummary } from '@/core/types';

export interface DashboardInput {
  games: readonly Game[];
  summaries: readonly GameSummary[];
  filter: StatsFilter;
  now: number;
  /** Current rating per pool (see core/rules). Needed for the 'last90' eligibility rules. */
  currentRatings?: CurrentRatings;
}

export const UNKNOWN_FAMILY = 'Unknown';
export const PHASES: readonly GamePhase[] = ['opening', 'middlegame', 'endgame'];

export function computeDashboard(input: DashboardInput): DashboardStats {
  const { filter, now } = input;
  const games = selectGames(input.games, filter, now, input.currentRatings);
  const byId = new Map(input.summaries.map((s) => [s.gameId, s]));
  const analyzed = games.flatMap((g) => {
    const summary = byId.get(g.id);
    return summary ? [{ game: g, summary }] : [];
  });

  const stats: DashboardStats = {
    filter,
    to: now,
    games: games.length,
    analyzedGames: analyzed.length,
    lowConfidence: analyzed.length < LOW_CONFIDENCE_GAMES,
    byColor: {
      white: resultCounts(games.filter((g) => g.playerColor === 'white')),
      black: resultCounts(games.filter((g) => g.playerColor === 'black')),
    },
    openings: openingStats(games),
    phases: phaseStats(analyzed.map((a) => a.summary)),
  };
  if (filter.range === 'last90') stats.from = windowStart(now);
  const theory = averageTheoryPly(analyzed);
  if (theory !== undefined) stats.averageTheoryPly = theory;
  return stats;
}

export function windowStart(now: number): number {
  return now - WINDOW_DAYS * DAY_MS;
}

/**
 * 'last90' uses the same eligibility rules as the analyzed window, but without
 * WINDOW_CAP: the cap only bounds engine work, not what the player wants to see.
 */
export function selectGames(
  games: readonly Game[],
  filter: StatsFilter,
  now: number,
  currentRatings?: CurrentRatings,
): Game[] {
  return games.filter(
    (g) =>
      (filter.site === undefined || g.site === filter.site) &&
      (filter.timeClass === undefined || g.timeClass === filter.timeClass) &&
      (filter.range === 'all' || isEligible(g, now, currentRatings)),
  );
}

export function resultCounts(games: readonly Pick<Game, 'result'>[]): ResultCounts {
  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const g of games) {
    if (g.result === 'win') wins++;
    else if (g.result === 'draw') draws++;
    else losses++;
  }
  const n = games.length;
  return { games: n, wins, draws, losses, score: n === 0 ? 0 : (wins + 0.5 * draws) / n };
}

export function openingFamily(openingName: string | undefined): string {
  const family = openingName?.split(':')[0]?.trim();
  return family ? family : UNKNOWN_FAMILY;
}

/**
 * One entry per (user color, family): the same opening is a different problem
 * with each color. Unnamed games form an "Unknown" family with no variations,
 * since there is nothing to break down.
 */
export function openingStats(games: readonly Game[]): OpeningFamilyStat[] {
  const families = new Map<string, { family: string; color: Color; games: Game[] }>();
  for (const g of games) {
    const family = openingFamily(g.openingName);
    const key = `${g.playerColor}|${family}`;
    let entry = families.get(key);
    if (!entry) families.set(key, (entry = { family, color: g.playerColor, games: [] }));
    entry.games.push(g);
  }
  const out = [...families.values()].map(
    (f): OpeningFamilyStat => ({
      family: f.family,
      color: f.color,
      results: resultCounts(f.games),
      lowConfidence: f.games.length < MIN_PATTERN_OCCURRENCES,
      variations: f.family === UNKNOWN_FAMILY ? [] : variationStats(f.games),
    }),
  );
  return out.sort(
    (a, b) =>
      b.results.games - a.results.games ||
      colorRank(a.color) - colorRank(b.color) ||
      a.family.localeCompare(b.family),
  );
}

function variationStats(games: readonly Game[]): OpeningVariationStat[] {
  const byName = new Map<string, Game[]>();
  for (const g of games) {
    const name = g.openingName!.trim();
    const list = byName.get(name);
    if (list) list.push(g);
    else byName.set(name, [g]);
  }
  const out = [...byName].map(([name, list]): OpeningVariationStat => {
    const v: OpeningVariationStat = {
      name,
      results: resultCounts(list),
      lowConfidence: list.length < MIN_PATTERN_OCCURRENCES,
    };
    const eco = mostCommon(list.map((g) => g.eco));
    if (eco !== undefined) v.eco = eco;
    return v;
  });
  return out.sort((a, b) => b.results.games - a.results.games || a.name.localeCompare(b.name));
}

/** The opening list repeats some names under several ECO codes; show the usual one. */
function mostCommon(values: readonly (string | undefined)[]): string | undefined {
  const counts = new Map<string, number>();
  let best: string | undefined;
  for (const v of values) {
    if (v === undefined) continue;
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (best === undefined || c > counts.get(best)!) best = v;
  }
  return best;
}

function colorRank(c: Color): number {
  return c === 'white' ? 0 : 1;
}

/**
 * Accuracy is weighted by the moves behind each game's phase value, so a game
 * with two endgame moves does not count as much as one with forty. Summaries
 * saved before phaseAccuracy/phaseMoves existed are left out of the accuracy
 * but still count for firstMistakeShare.
 */
export function phaseStats(summaries: readonly GameSummary[]): PhaseStat[] {
  return PHASES.map((phase): PhaseStat => {
    let weighted = 0;
    let moves = 0;
    let firstMistakes = 0;
    for (const s of summaries) {
      if (s.firstMistakePhase === phase) firstMistakes++;
      const acc = s.phaseAccuracy?.[phase];
      const n = s.phaseMoves?.[phase];
      if (acc === undefined || n === undefined || !(n > 0) || !Number.isFinite(acc)) continue;
      weighted += acc * n;
      moves += n;
    }
    const stat: PhaseStat = {
      phase,
      moves,
      firstMistakeShare: summaries.length === 0 ? 0 : firstMistakes / summaries.length,
    };
    if (moves > 0) stat.accuracy = weighted / moves;
    return stat;
  });
}

/**
 * theoryPly is 0 both for "no opening matched" and, in principle, for "left
 * theory at once". Only the second is a real data point, so a 0 counts only
 * when the game has an opening name; otherwise unnamed games would drag the
 * average toward 0.
 */
export function averageTheoryPly(analyzed: readonly { game: Game; summary: GameSummary }[]): number | undefined {
  let sum = 0;
  let n = 0;
  for (const { game, summary } of analyzed) {
    const t = summary.theoryPly;
    if (t === undefined || !Number.isFinite(t)) continue;
    if (t <= 0 && !game.openingName) continue;
    sum += t;
    n++;
  }
  return n === 0 ? undefined : sum / n;
}
