import { DAY_MS, LOW_CONFIDENCE_GAMES, MIN_PATTERN_OCCURRENCES, WINDOW_DAYS } from '@/core/constants';
import { currentRatingsFrom, isEligible } from '@/core/rules';
import type {
  DashboardStats,
  OpeningFamilyStat,
  OpeningVariationStat,
  PhaseStat,
  ResultCounts,
  StatsFilter,
} from '@/core/contracts';
import type { Color, Game, GamePhase, GameSummary } from '@/core/types';

/**
 * Dashboard statistics computed in memory, following the StatsService contract,
 * so demo mode and UI tests see numbers consistent with the mock games.
 */

const PHASES: readonly GamePhase[] = ['opening', 'middlegame', 'endgame'];

export function resultCounts(games: readonly Pick<Game, 'result'>[]): ResultCounts {
  const wins = games.filter((g) => g.result === 'win').length;
  const draws = games.filter((g) => g.result === 'draw').length;
  const losses = games.length - wins - draws;
  return {
    games: games.length,
    wins,
    draws,
    losses,
    score: games.length === 0 ? 0 : (wins + 0.5 * draws) / games.length,
  };
}

function familyOf(name: string | undefined): string {
  const family = name?.split(':')[0]?.trim();
  return family ? family : 'Unknown';
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

const byGamesThenName = <T extends { results: ResultCounts }>(name: (x: T) => string) => (a: T, b: T) =>
  b.results.games - a.results.games || name(a).localeCompare(name(b));

function openingStats(games: readonly Game[]): OpeningFamilyStat[] {
  const families: OpeningFamilyStat[] = [];
  for (const [key, list] of groupBy(games, (g) => `${g.playerColor}|${familyOf(g.openingName)}`)) {
    const [color, family] = key.split('|') as [Color, string];
    const variations: OpeningVariationStat[] = [...groupBy(list, (g) => g.openingName?.trim() || 'Unknown')].map(
      ([name, vs]) => {
        const results = resultCounts(vs);
        const v: OpeningVariationStat = { name, results, lowConfidence: results.games < MIN_PATTERN_OCCURRENCES };
        const eco = vs.find((g) => g.eco)?.eco;
        if (eco) v.eco = eco;
        return v;
      },
    );
    variations.sort(byGamesThenName((v) => v.name));
    const results = resultCounts(list);
    families.push({ family, color, results, lowConfidence: results.games < MIN_PATTERN_OCCURRENCES, variations });
  }
  return families.sort(byGamesThenName((f) => `${f.family} ${f.color}`));
}

function phaseStats(summaries: readonly GameSummary[]): PhaseStat[] {
  return PHASES.map((phase) => {
    let moves = 0;
    let weighted = 0;
    for (const s of summaries) {
      const acc = s.phaseAccuracy?.[phase];
      const n = s.phaseMoves?.[phase] ?? 0;
      if (acc === undefined || n === 0) continue;
      moves += n;
      weighted += acc * n;
    }
    const firstMistakes = summaries.filter((s) => s.firstMistakePhase === phase).length;
    const stat: PhaseStat = {
      phase,
      moves,
      firstMistakeShare: summaries.length === 0 ? 0 : firstMistakes / summaries.length,
    };
    if (moves > 0) stat.accuracy = weighted / moves;
    return stat;
  });
}

/** `games` newest first; `summaries` for any subset of them. */
export function computeDashboard(
  games: readonly Game[],
  summaries: readonly GameSummary[],
  filter: StatsFilter,
  now: number,
): DashboardStats {
  // Current ratings come from every game, like the analysis window does.
  const current = currentRatingsFrom(games);
  const counted = games.filter(
    (g) =>
      (filter.range === 'all' || isEligible(g, now, current)) &&
      (!filter.site || g.site === filter.site) &&
      (!filter.timeClass || g.timeClass === filter.timeClass),
  );
  const ids = new Set(counted.map((g) => g.id));
  const analyzed = summaries.filter((s) => ids.has(s.gameId));
  const theory = analyzed.flatMap((s) => (s.theoryPly === undefined ? [] : [s.theoryPly]));

  const stats: DashboardStats = {
    filter,
    to: now,
    games: counted.length,
    analyzedGames: analyzed.length,
    lowConfidence: analyzed.length < LOW_CONFIDENCE_GAMES,
    byColor: {
      white: resultCounts(counted.filter((g) => g.playerColor === 'white')),
      black: resultCounts(counted.filter((g) => g.playerColor === 'black')),
    },
    openings: openingStats(counted),
    phases: phaseStats(analyzed),
  };
  if (filter.range === 'last90') stats.from = now - WINDOW_DAYS * DAY_MS;
  if (theory.length > 0) stats.averageTheoryPly = theory.reduce((a, b) => a + b, 0) / theory.length;
  return stats;
}
