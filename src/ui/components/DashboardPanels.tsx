import { Fragment, useId, useState, type ReactNode } from 'react';
import { LOW_CONFIDENCE_GAMES, MIN_PATTERN_OCCURRENCES } from '@/core/constants';
import type { DashboardStats, OpeningFamilyStat, OpeningVariationStat, PhaseStat, ResultCounts } from '@/core/contracts';
import type { Color } from '@/core/types';
import { COLOR_NAMES, PHASE_NAMES } from '../lib/format';
import {
  FEW_GAMES_TIP,
  favoriteOpenings,
  percent,
  plural,
  scopeLabel,
  sortOpenings,
  theoryExitMove,
  type OpeningSortKey,
  type SortDirection,
} from '../lib/dashboard';

const COLORS: readonly Color[] = ['white', 'black'];

/** Panel shell: every panel names its scope so the 90-day default is never hidden. */
function Panel({ title, scope, children, className = '' }: { title: string; scope: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`panel dash-panel ${className}`} aria-labelledby={id}>
      <header className="dash-panel-header">
        <h2 id={id}>{title}</h2>
        <p className="scope-tag">{scope}</p>
      </header>
      {children}
    </section>
  );
}

/** "62% · 13 games": a percentage never appears without its sample size. */
function Share({ share, n, noun = 'game' }: { share: number; n: number; noun?: string }) {
  return (
    <span className="share">
      <span className="share-value">{percent(share)}</span> <span className="muted">· {plural(n, noun)}</span>
    </span>
  );
}

function FewGames() {
  return (
    <span className="few-games" title={FEW_GAMES_TIP}>
      few games
    </span>
  );
}

const SEGMENTS = [
  { key: 'wins', result: 'win', letter: 'W', name: 'Wins' },
  { key: 'draws', result: 'draw', letter: 'D', name: 'Draws' },
  { key: 'losses', result: 'loss', letter: 'L', name: 'Losses' },
] as const;

function ResultBar({ results }: { results: ResultCounts }) {
  return (
    <>
      {results.games > 0 && (
        // The legend below carries the same numbers as text; the bar is a visual aid.
        <div className="result-bar" aria-hidden="true">
          {SEGMENTS.filter((s) => results[s.key] > 0).map((s) => (
            <span key={s.key} className={`result-seg seg-${s.result}`} style={{ flexGrow: results[s.key] }}>
              {s.letter}
            </span>
          ))}
        </div>
      )}
      <ul className="result-legend">
        {SEGMENTS.map((s) => (
          <li key={s.key}>
            <span className={`swatch seg-${s.result}`} aria-hidden="true">
              {s.letter}
            </span>
            {s.name} <strong>{results[s.key]}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ResultsByColor({ stats }: { stats: DashboardStats }) {
  return (
    <Panel title="Results by color" scope={scopeLabel(stats)}>
      <div className="color-cards">
        {COLORS.map((color) => {
          const r = stats.byColor[color];
          return (
            <article key={color} className="color-card" aria-label={`As ${COLOR_NAMES[color]}`} data-testid={`color-${color}`}>
              <h3>
                <span className={`color-dot ${color}`} aria-hidden="true" />
                As {COLOR_NAMES[color]}
              </h3>
              {r.games === 0 ? (
                <p className="muted">No games as {COLOR_NAMES[color]}.</p>
              ) : (
                <>
                  <p className="big-stat">
                    Score <Share share={r.score} n={r.games} />
                  </p>
                  <ResultBar results={r} />
                </>
              )}
            </article>
          );
        })}
      </div>
    </Panel>
  );
}

export function FavoriteOpenings({ stats }: { stats: DashboardStats }) {
  return (
    <Panel title="Most played openings" scope={scopeLabel(stats)}>
      <p className="muted dash-note">Openings reached in your games, including the ones your opponents chose.</p>
      <div className="color-cards">
        {COLORS.map((color) => {
          const top = favoriteOpenings(stats.openings, color);
          const max = top[0]?.results.games ?? 1;
          const headingId = `fav-${color}`;
          return (
            <div key={color} className="favorites">
              <h3 id={headingId}>
                <span className={`color-dot ${color}`} aria-hidden="true" />
                As {COLOR_NAMES[color]}
              </h3>
              {top.length === 0 ? (
                <p className="muted">No games as {COLOR_NAMES[color]}.</p>
              ) : (
                <ol className="favorite-list" aria-labelledby={headingId}>
                  {top.map((o) => (
                    <li key={o.family}>
                      <span className="favorite-name">{o.family}</span>
                      <span className="favorite-count">{plural(o.results.games, 'game')}</span>
                      <span className="favorite-bar" aria-hidden="true">
                        <span style={{ width: `${(o.results.games / max) * 100}%` }} />
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function wdl(r: ResultCounts) {
  return (
    <span className="wdl" aria-label={`${r.wins} wins, ${r.draws} draws, ${r.losses} losses`}>
      <span className="result-win">{r.wins}</span>/<span className="result-draw">{r.draws}</span>/
      <span className="result-loss">{r.losses}</span>
    </span>
  );
}

function VariationRow({ v }: { v: OpeningVariationStat }) {
  return (
    <tr className={`variation${v.lowConfidence ? ' low-confidence' : ''}`}>
      <th scope="row">
        <span className="variation-name">
          {v.eco && <span className="eco">{v.eco}</span>} {v.name}
        </span>
        {v.lowConfidence && <FewGames />}
      </th>
      <td className="col-color" />
      <td className="num">{v.results.games}</td>
      <td className="num">{wdl(v.results)}</td>
      <td className="num">
        <Share share={v.results.score} n={v.results.games} />
      </td>
    </tr>
  );
}

function SortButton({
  label,
  column,
  sort,
  onSort,
}: {
  label: string;
  column: OpeningSortKey;
  sort: { key: OpeningSortKey; direction: SortDirection };
  onSort: (key: OpeningSortKey) => void;
}) {
  const active = sort.key === column;
  return (
    <button type="button" className="sort-button" onClick={() => onSort(column)}>
      {label}
      <span aria-hidden="true" className={active ? '' : 'sort-idle'}>
        {active && sort.direction === 'asc' ? ' ▲' : ' ▼'}
      </span>
    </button>
  );
}

export function OpeningsTable({ stats }: { stats: DashboardStats }) {
  const [sort, setSort] = useState<{ key: OpeningSortKey; direction: SortDirection }>({ key: 'games', direction: 'desc' });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const baseId = useId();
  const noteId = `${baseId}-note`;
  const rows = sortOpenings(stats.openings, sort.key, sort.direction);
  const ariaSort = (key: OpeningSortKey) =>
    sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined;
  const onSort = (key: OpeningSortKey) =>
    setSort((s) => (s.key === key ? { key, direction: s.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'desc' }));
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <Panel title="Openings by result" scope={scopeLabel(stats)} className="openings-panel">
      {rows.length === 0 ? (
        <p className="muted">No openings to show.</p>
      ) : (
        <>
          <div className="openings-wrap">
            <table className="openings-table" aria-describedby={noteId}>
              <caption className="visually-hidden">Opening families with your results; expand a family to see its variations.</caption>
              <thead>
                <tr>
                  <th scope="col">Opening</th>
                  <th scope="col" className="col-color">
                    Color
                  </th>
                  <th scope="col" className="num" aria-sort={ariaSort('games')}>
                    <SortButton label="Games" column="games" sort={sort} onSort={onSort} />
                  </th>
                  <th scope="col" className="num">
                    <abbr title="Wins / draws / losses">W/D/L</abbr>
                  </th>
                  <th scope="col" className="num" aria-sort={ariaSort('score')}>
                    <SortButton label="Score" column="score" sort={sort} onSort={onSort} />
                  </th>
                </tr>
              </thead>
              {rows.map((o: OpeningFamilyStat) => {
                const key = `${o.color}|${o.family}`;
                const expanded = open.has(key);
                const variationsId = `${baseId}-${o.color}-${o.family.replace(/[^a-z0-9]+/gi, '-')}`;
                return (
                  <Fragment key={key}>
                    <tbody>
                      <tr className={`family-row${o.lowConfidence ? ' low-confidence' : ''}`} onClick={() => toggle(key)}>
                        <th scope="row">
                          <button
                            type="button"
                            className="expand-button"
                            aria-expanded={expanded}
                            aria-controls={variationsId}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggle(key);
                            }}
                          >
                            <span className="chevron" aria-hidden="true">
                              {expanded ? '▾' : '▸'}
                            </span>
                            {o.family}
                          </button>
                          <span className="inline-color">as {COLOR_NAMES[o.color]}</span>
                          {o.lowConfidence && <FewGames />}
                        </th>
                        <td className="col-color">
                          <span className={`color-dot ${o.color}`} aria-hidden="true" />
                          {COLOR_NAMES[o.color]}
                        </td>
                        <td className="num">{o.results.games}</td>
                        <td className="num">{wdl(o.results)}</td>
                        <td className="num">
                          <Share share={o.results.score} n={o.results.games} />
                        </td>
                      </tr>
                    </tbody>
                    <tbody id={variationsId} hidden={!expanded} className="variations">
                      {expanded && o.variations.map((v) => <VariationRow key={v.name} v={v} />)}
                    </tbody>
                  </Fragment>
                );
              })}
            </table>
          </div>
          <p className="note" id={noteId}>
            Greyed rows marked “few games” have fewer than {MIN_PATTERN_OCCURRENCES} games, too few to tell a pattern
            from chance. Select a family to see its variations.
          </p>
        </>
      )}
    </Panel>
  );
}

function PhaseCard({ stat, analyzed }: { stat: PhaseStat; analyzed: number }) {
  const name = PHASE_NAMES[stat.phase];
  return (
    <li className="phase-card" aria-label={name} data-testid={`phase-${stat.phase}`}>
      <h3>{name}</h3>
      {stat.accuracy === undefined ? (
        <>
          <p className="big-stat muted" aria-hidden="true">
            —
          </p>
          <p className="muted">No analyzed moves in this phase yet.</p>
        </>
      ) : (
        <>
          <p className="big-stat">
            {stat.accuracy.toFixed(1)}% <span className="muted phase-moves">· {plural(stat.moves, 'move')}</span>
          </p>
          <p className="muted">accuracy</p>
        </>
      )}
      <p className="first-mistake">
        First mistake happened here: <Share share={stat.firstMistakeShare} n={analyzed} />
      </p>
    </li>
  );
}

export function PhasePanel({ stats }: { stats: DashboardStats }) {
  const analyzed = stats.analyzedGames;
  return (
    <Panel title="Accuracy by phase" scope={scopeLabel(stats, analyzed, 'analyzed game')}>
      {analyzed === 0 ? (
        <p className="muted">No analyzed games in this selection yet. Phase accuracy appears as analysis finishes.</p>
      ) : (
        <>
          <ul className="phase-cards">
            {stats.phases.map((p) => (
              <PhaseCard key={p.phase} stat={p} analyzed={analyzed} />
            ))}
          </ul>
          <p className="theory" data-testid="theory-depth">
            {stats.averageTheoryPly === undefined ? (
              'Not enough data on known theory yet.'
            ) : (
              <>
                You leave theory around <strong>move {theoryExitMove(stats.averageTheoryPly)}</strong>{' '}
                <span className="muted">· average of {plural(analyzed, 'analyzed game')}</span>
              </>
            )}
          </p>
        </>
      )}
      <p className="note">Opening accuracy excludes known-theory moves.</p>
    </Panel>
  );
}

export function LowConfidenceBanner({ analyzed }: { analyzed: number }) {
  return (
    <p className="banner banner-warn" role="note">
      <strong>Fewer than {LOW_CONFIDENCE_GAMES} analyzed games: patterns are not reliable yet.</strong>{' '}
      <span>{plural(analyzed, 'analyzed game')} so far in this selection.</span>
    </p>
  );
}
