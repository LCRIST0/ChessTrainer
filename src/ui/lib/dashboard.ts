import { MIN_PATTERN_OCCURRENCES, WINDOW_DAYS } from '@/core/constants';
import type { DashboardStats, OpeningFamilyStat, StatsFilter } from '@/core/contracts';
import type { Site, TimeClass } from '@/core/types';
import { SITE_NAMES, TIME_CLASS_NAMES, formatDate, moveNumber } from './format';

const SITES = Object.keys(SITE_NAMES) as Site[];
const TIME_CLASSES = Object.keys(TIME_CLASS_NAMES) as TimeClass[];

/** Reads the dashboard filter from the URL; unknown values fall back to the default. */
export function filterFromParams(params: URLSearchParams): StatsFilter {
  const filter: StatsFilter = { range: params.get('range') === 'all' ? 'all' : 'last90' };
  const site = params.get('site');
  const tc = params.get('tc');
  if (site && (SITES as string[]).includes(site)) filter.site = site as Site;
  if (tc && (TIME_CLASSES as string[]).includes(tc)) filter.timeClass = tc as TimeClass;
  return filter;
}

/** Inverse of filterFromParams. Defaults are left out so the plain URL means "last 90 days". */
export function paramsFromFilter(filter: StatsFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.range === 'all') params.set('range', 'all');
  if (filter.site) params.set('site', filter.site);
  if (filter.timeClass) params.set('tc', filter.timeClass);
  return params;
}

export const RANGE_NAMES: Record<StatsFilter['range'], string> = {
  last90: `Last ${WINDOW_DAYS} days`,
  all: 'All time',
};

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Whole percent of a 0..1 share. */
export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** "Last 90 days · 84 games": the scope every panel repeats. */
export function scopeLabel(stats: Pick<DashboardStats, 'filter' | 'games'>, count = stats.games, noun = 'game'): string {
  return `${RANGE_NAMES[stats.filter.range]} · ${plural(count, noun)}`;
}

/** "Sep 8, 2026 – Dec 7, 2026", or undefined for all time. */
export function dateSpan(stats: Pick<DashboardStats, 'from' | 'to'>): string | undefined {
  return stats.from === undefined ? undefined : `${formatDate(stats.from)} – ${formatDate(stats.to)}`;
}

/** Site and time class in words, e.g. "Chess.com · Rapid"; empty when unfiltered. */
export function filterLabel(filter: StatsFilter): string {
  return [filter.site && SITE_NAMES[filter.site], filter.timeClass && TIME_CLASS_NAMES[filter.timeClass]]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Move number where play usually leaves theory. theoryPly is the last book
 * ply, so the first move out of book is the next ply.
 */
export function theoryExitMove(averageTheoryPly: number): number {
  return moveNumber(Math.round(averageTheoryPly) + 1);
}

export type OpeningSortKey = 'games' | 'score';
export type SortDirection = 'asc' | 'desc';

export function sortOpenings(
  openings: readonly OpeningFamilyStat[],
  key: OpeningSortKey,
  direction: SortDirection,
): OpeningFamilyStat[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...openings].sort(
    (a, b) =>
      sign * (a.results[key] - b.results[key]) ||
      // Ties: more games first, then by name, so the order never jumps around.
      b.results.games - a.results.games ||
      a.family.localeCompare(b.family) ||
      a.color.localeCompare(b.color),
  );
}

/** Top families for one color by games played. */
export function favoriteOpenings(openings: readonly OpeningFamilyStat[], color: OpeningFamilyStat['color'], n = 5) {
  return sortOpenings(
    openings.filter((o) => o.color === color),
    'games',
    'desc',
  ).slice(0, n);
}

export const FEW_GAMES_TIP = `Fewer than ${MIN_PATTERN_OCCURRENCES} games: too few to tell a pattern from chance.`;
