import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Game, GameSummary, Result, Site, TimeClass } from '@/core/types';
import { WINDOW_CAP } from '@/core/constants';
import { EXCLUSION_TEXT, currentRatingsFrom, exclusionReason, type CurrentRatings } from '@/core/rules';
import { useServices } from '../services';
import { useQueueProgress } from '../hooks/useQueueProgress';
import { COLOR_NAMES, RESULT_NAMES, SITE_NAMES, TIME_CLASS_NAMES, formatDate } from '../lib/format';

interface GamesData {
  games: Game[];
  total: number;
  windowIds: Set<string>;
  summaries: Map<string, GameSummary>;
  /** gameId → error message for games whose analysis failed. */
  failures: Map<string, string>;
  /** Latest rating per site and time control, for the skip reasons. */
  current: CurrentRatings;
}

type Filter<T extends string> = T | 'all';

export type AnalysisStatus = 'analyzed' | 'analyzing' | 'queued' | 'failed' | 'outside';

const STATUS_TEXT: Record<AnalysisStatus, string> = {
  analyzed: 'Analyzed',
  analyzing: 'Analyzing…',
  queued: 'Queued',
  failed: 'Failed',
  outside: 'Outside window',
};

export function analysisStatus(
  gameId: string,
  data: Pick<GamesData, 'windowIds' | 'summaries'> & Partial<Pick<GamesData, 'failures'>>,
  currentGameId: string | undefined,
): AnalysisStatus {
  if (data.summaries.has(gameId)) return 'analyzed';
  if (currentGameId === gameId) return 'analyzing';
  if (data.failures?.has(gameId)) return 'failed';
  return data.windowIds.has(gameId) ? 'queued' : 'outside';
}

/** Why a game is not in the analyzed window, in words. */
export function outsideReason(game: Game, now: number, current?: CurrentRatings): string {
  const reason = exclusionReason(game, now, current);
  return reason ? EXCLUSION_TEXT[reason] : `Beyond the ${WINDOW_CAP} most recent games`;
}

function useGamesData(): GamesData | undefined {
  const { repo, queue } = useServices();
  const [data, setData] = useState<GamesData>();
  const [version, setVersion] = useState(0);

  useEffect(() => queue.onGameAnalyzed(() => setVersion((v) => v + 1)), [queue]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [games, total, window, failed] = await Promise.all([
        repo.listGames(),
        repo.countGames(),
        repo.getAnalyzedWindow(),
        queue.failures(),
      ]);
      const summaries = await repo.listSummaries(games.map((g) => g.id));
      if (cancelled) return;
      setData({
        games,
        total,
        windowIds: new Set(window.map((g) => g.id)),
        summaries: new Map(summaries.map((s) => [s.gameId, s])),
        failures: new Map(failed.map((e) => [e.gameId, e.error ?? 'Analysis failed'])),
        current: currentRatingsFrom(games), // listGames() is newest first
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [repo, queue, version]);

  return data;
}

export function GamesScreen() {
  const data = useGamesData();
  const progress = useQueueProgress();
  const navigate = useNavigate();
  const [site, setSite] = useState<Filter<Site>>('all');
  const [timeClass, setTimeClass] = useState<Filter<TimeClass>>('all');
  const [result, setResult] = useState<Filter<Result>>('all');

  const visible = useMemo(
    () =>
      (data?.games ?? []).filter(
        (g) =>
          (site === 'all' || g.site === site) &&
          (timeClass === 'all' || g.timeClass === timeClass) &&
          (result === 'all' || g.result === result),
      ),
    [data, site, timeClass, result],
  );

  if (!data) {
    return <p className="muted">Loading games…</p>;
  }

  if (data.total === 0) {
    return (
      <section className="panel empty">
        <h1>No games yet</h1>
        <p>
          <Link to="/">Connect your Lichess or Chess.com account</Link> to import your games.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="games-heading" className="stack">
      <div className="games-header">
        <h1 id="games-heading">Games</h1>
        <p className="muted" aria-live="polite">
          Showing {visible.length} of {data.total} games · {data.windowIds.size} in the analyzed window
        </p>
      </div>

      <div className="filters" role="group" aria-label="Filters">
        <div className="field">
          <label htmlFor="filter-site">Site</label>
          <select id="filter-site" value={site} onChange={(e) => setSite(e.target.value as Filter<Site>)}>
            <option value="all">All sites</option>
            {(Object.keys(SITE_NAMES) as Site[]).map((s) => (
              <option key={s} value={s}>
                {SITE_NAMES[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-time">Time class</label>
          <select
            id="filter-time"
            value={timeClass}
            onChange={(e) => setTimeClass(e.target.value as Filter<TimeClass>)}
          >
            <option value="all">All time classes</option>
            {(Object.keys(TIME_CLASS_NAMES) as TimeClass[]).map((t) => (
              <option key={t} value={t}>
                {TIME_CLASS_NAMES[t]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-result">Result</label>
          <select id="filter-result" value={result} onChange={(e) => setResult(e.target.value as Filter<Result>)}>
            <option value="all">All results</option>
            {(Object.keys(RESULT_NAMES) as Result[]).map((r) => (
              <option key={r} value={r}>
                {RESULT_NAMES[r]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="panel">No games match these filters.</p>
      ) : (
        <div className="table-wrap">
          <table className="games-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Site</th>
                <th scope="col">Time</th>
                <th scope="col">Color</th>
                <th scope="col">Opponent</th>
                <th scope="col">Opening</th>
                <th scope="col">Result</th>
                <th scope="col">Accuracy</th>
                <th scope="col">Analysis</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((g) => {
                const summary = data.summaries.get(g.id);
                const status = analysisStatus(g.id, data, progress.currentGameId);
                return (
                  <tr key={g.id} className="game-row" onClick={() => navigate(`/games/${encodeURIComponent(g.id)}`)}>
                    <td data-label="Date"><span className="cell">{formatDate(g.playedAt)}</span></td>
                    <td data-label="Site"><span className="cell">{SITE_NAMES[g.site]}</span></td>
                    <td data-label="Time"><span className="cell">{TIME_CLASS_NAMES[g.timeClass]}</span></td>
                    <td data-label="Color"><span className="cell">
                      <span className={`color-dot ${g.playerColor}`} aria-hidden="true" />
                      {COLOR_NAMES[g.playerColor]}
                    </span></td>
                    <td data-label="Opponent"><span className="cell">
                      <Link to={`/games/${encodeURIComponent(g.id)}`} onClick={(e) => e.stopPropagation()}>
                        {g.opponentName}
                      </Link>
                      {g.opponentRating !== undefined && <span className="muted"> ({g.opponentRating})</span>}
                    </span></td>
                    <td data-label="Opening" className="opening-cell"><span className="cell">
                      {g.eco || g.openingName ? (
                        <>
                          {g.eco && <span className="eco">{g.eco}</span>} {g.openingName}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </span></td>
                    <td data-label="Result"><span className="cell">
                      <span className={`result result-${g.result}`}>{RESULT_NAMES[g.result]}</span>
                    </span></td>
                    <td data-label="Accuracy"><span className="cell">{summary ? summary.accuracy.toFixed(1) : <span className="muted">—</span>}</span></td>
                    <td data-label="Analysis"><span className="cell">
                      <span
                        className={`status status-${status}`}
                        title={status === 'failed' ? data.failures.get(g.id) : undefined}
                      >
                        {status === 'outside' ? `Skipped: ${outsideReason(g, Date.now(), data.current).toLowerCase()}` : STATUS_TEXT[status]}
                      </span>
                    </span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
