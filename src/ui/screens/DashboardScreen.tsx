import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MAX_RATING_GAP } from '@/core/constants';
import type { DashboardStats, StatsFilter } from '@/core/contracts';
import type { Site, TimeClass } from '@/core/types';
import { getLogger } from '@/log';
import { useServices } from '../services';
import { SITE_NAMES, TIME_CLASS_NAMES } from '../lib/format';
import { RANGE_NAMES, dateSpan, filterFromParams, filterLabel, paramsFromFilter, plural } from '../lib/dashboard';
import {
  FavoriteOpenings,
  LowConfidenceBanner,
  OpeningsTable,
  PhasePanel,
  ResultsByColor,
} from '../components/DashboardPanels';

const log = getLogger('ui');

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; stats: DashboardStats; totalGames: number };

function useDashboard(filter: StatsFilter) {
  const { stats, repo, queue } = useServices();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(true);
  const { range, site, timeClass } = filter;

  useEffect(() => queue.onGameAnalyzed(() => setVersion((v) => v + 1)), [queue]);

  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    const current: StatsFilter = { range };
    if (site) current.site = site;
    if (timeClass) current.timeClass = timeClass;
    // The previous numbers stay on screen while new ones load, so a background
    // refresh after each analyzed game does not flash a spinner.
    Promise.all([stats.getDashboard(current), repo.countGames()])
      .then(([data, totalGames]) => {
        if (!cancelled) setState({ status: 'ready', stats: data, totalGames });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        log.error(
          'ui.dashboard_failed',
          'Could not load the dashboard statistics.',
          { range, site: site ?? 'all', timeClass: timeClass ?? 'all' },
          error,
        );
        setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stats, repo, range, site, timeClass, version]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setVersion((v) => v + 1);
  }, []);

  return { state, busy, retry };
}

function eligibilityText(range: StatsFilter['range']): string {
  return range === 'last90'
    ? `Eligible games only, by the same rules as the analysis: both players rated, rating gap under ${MAX_RATING_GAP}, and not far below your current level.`
    : 'Every imported game, including ones the analysis skips.';
}

export function DashboardScreen() {
  const [params, setParams] = useSearchParams();
  const filter = useMemo(() => filterFromParams(params), [params]);
  const { state, busy, retry } = useDashboard(filter);

  const update = (change: Partial<StatsFilter>) => {
    const next: StatsFilter = { ...filter, ...change };
    if (!next.site) delete next.site;
    if (!next.timeClass) delete next.timeClass;
    setParams(paramsFromFilter(next), { replace: true });
    const where = filterLabel(next);
    log.info('ui.dashboard_filter', `Dashboard shows ${RANGE_NAMES[next.range].toLowerCase()}${where ? ` (${where})` : ''}.`, {
      range: next.range,
      site: next.site ?? 'all',
      timeClass: next.timeClass ?? 'all',
    });
  };

  if (state.status === 'loading') return <p className="muted">Loading dashboard…</p>;

  if (state.status === 'error') {
    return (
      <section className="panel empty" role="alert">
        <h1>Could not load your statistics</h1>
        <p className="error">{state.message}</p>
        <p>
          <button type="button" onClick={retry}>
            Try again
          </button>
        </p>
      </section>
    );
  }

  if (state.totalGames === 0) {
    return (
      <section className="panel empty">
        <h1>No games yet</h1>
        <p>
          <Link to="/">Connect your Lichess or Chess.com account</Link> to see your dashboard.
        </p>
      </section>
    );
  }

  const { stats } = state;
  const span = dateSpan(stats);
  const where = filterLabel(stats.filter);

  return (
    <section aria-labelledby="dashboard-heading" className="stack dashboard" aria-busy={busy}>
      <header className="dashboard-header">
        <h1 id="dashboard-heading">Dashboard</h1>
        <p className="dashboard-scope" aria-live="polite" data-testid="dashboard-scope">
          <strong>
            {RANGE_NAMES[stats.filter.range]} · {plural(stats.games, 'game')}
          </strong>
          {span && <span> · {span}</span>}
          {where && <span> · {where}</span>}
          <span className="muted"> · {plural(stats.analyzedGames, 'analyzed', 'analyzed')}</span>
        </p>
        <p className="note">{eligibilityText(stats.filter.range)}</p>
      </header>

      <div className="filters" role="group" aria-label="Dashboard filters">
        <div className="field field-range">
          <span className="field-label" id="range-label">
            Range
          </span>
          <div className="segmented" role="group" aria-labelledby="range-label">
            {(['last90', 'all'] as const).map((range) => (
              <button
                key={range}
                type="button"
                aria-pressed={filter.range === range}
                onClick={() => filter.range !== range && update({ range })}
              >
                {RANGE_NAMES[range]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="dash-site">Site</label>
          <select
            id="dash-site"
            value={filter.site ?? 'all'}
            onChange={(e) => update({ site: e.target.value === 'all' ? undefined : (e.target.value as Site) })}
          >
            <option value="all">All sites</option>
            {(Object.keys(SITE_NAMES) as Site[]).map((s) => (
              <option key={s} value={s}>
                {SITE_NAMES[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="dash-tc">Time control</label>
          <select
            id="dash-tc"
            value={filter.timeClass ?? 'all'}
            onChange={(e) =>
              update({ timeClass: e.target.value === 'all' ? undefined : (e.target.value as TimeClass) })
            }
          >
            <option value="all">All time controls</option>
            {(Object.keys(TIME_CLASS_NAMES) as TimeClass[]).map((t) => (
              <option key={t} value={t}>
                {TIME_CLASS_NAMES[t]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {stats.games === 0 ? (
        <section className="panel empty">
          <h2>No games in this selection</h2>
          <p className="muted">
            {RANGE_NAMES[stats.filter.range]}
            {where ? ` · ${where}` : ''} has no games.
          </p>
          {stats.filter.range === 'last90' && (
            <p>
              <button type="button" onClick={() => update({ range: 'all' })}>
                Show all time
              </button>
            </p>
          )}
        </section>
      ) : (
        <>
          {stats.lowConfidence && <LowConfidenceBanner analyzed={stats.analyzedGames} />}
          <div className="dash-grid">
            <ResultsByColor stats={stats} />
            <FavoriteOpenings stats={stats} />
          </div>
          <OpeningsTable stats={stats} />
          <PhasePanel stats={stats} />
        </>
      )}
    </section>
  );
}
