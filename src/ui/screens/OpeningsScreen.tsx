import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { DetectedLine, OpeningEntry, OpeningSuggestion } from '@/core/contracts';
import type { Color, Repertoire, RepertoireSource } from '@/core/types';
import { useServices } from '../services';
import { ConfirmButton } from '../components/ConfirmButton';
import { COLOR_NAMES } from '../lib/format';
import { colorOfLastMove, formatLine, mainLineOf, percent, warningText } from '../lib/openings';
import { getLogger } from '@/log';

const log = getLogger('ui');

export const SEARCH_DEBOUNCE_MS = 250;
const COLORS: readonly Color[] = ['white', 'black'];

type Load<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

interface RepertoireRow {
  rep: Repertoire;
  cards: number;
  due: number;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

function useLoad<T>(load: () => Promise<T>, event: string, what: string): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => !cancelled && setState({ status: 'ready', data }),
      (err: unknown) => {
        if (cancelled) return;
        log.error(event, `Could not load ${what}`, undefined, err);
        setState({ status: 'error', message: errorText(err) });
      },
    );
    return () => {
      cancelled = true;
    };
    // `load` is recreated each render; `tick` is the reload switch.
  }, [tick]);
  return [state, useCallback(() => setTick((t) => t + 1), [])];
}

function LoadMessage({ state, what }: { state: Load<unknown>; what: string }) {
  if (state.status === 'loading') return <p className="muted">Loading {what}…</p>;
  if (state.status === 'error')
    return (
      <p role="alert" className="error">
        Could not load {what}: {state.message} <Link to="/log?level=warn,error">See what happened</Link>
      </p>
    );
  return null;
}

/** Creates a repertoire, logs it and opens it; shared by every "add" button on the screen. */
function useCreate() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const run = async (key: string, source: RepertoireSource, create: () => Promise<Repertoire>) => {
    setBusy(key);
    setError(undefined);
    try {
      const rep = await create();
      log.info('ui.repertoire_created', `Repertoire "${rep.name}" created`, { source, repertoireId: rep.id, color: rep.color });
      navigate(`/openings/${encodeURIComponent(rep.id)}`);
    } catch (err) {
      log.error('ui.repertoire_create_failed', 'Could not create the repertoire', { source }, err);
      setError(`Could not create the repertoire: ${errorText(err)}`);
      setBusy(undefined);
    }
  };
  return { busy, error, run };
}

// ---------- my repertoires ----------

function MyRepertoires({ state, reload }: { state: Load<RepertoireRow[]>; reload: () => void }) {
  const { repertoires } = useServices();
  return (
    <section className="panel" aria-labelledby="mine-heading">
      <h2 id="mine-heading">My repertoires</h2>
      <LoadMessage state={state} what="your repertoires" />
      {state.status === 'ready' && state.data.length === 0 && (
        <p className="muted">No repertoires yet. Train one of your lines, pick a suggestion, or search for any opening below.</p>
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="rep-list">
          {state.data.map(({ rep, cards, due }) => (
            <li key={rep.id} className="rep-row">
              <div className="rep-main">
                <Link to={`/openings/${encodeURIComponent(rep.id)}`} className="rep-name">
                  {rep.name}
                </Link>
                <span className="muted">
                  <span className={`color-dot ${rep.color}`} aria-hidden="true" /> {COLOR_NAMES[rep.color]} · {cards}{' '}
                  {cards === 1 ? 'card' : 'cards'} · <strong className={due > 0 ? 'due-count' : undefined}>{due} due</strong>
                </span>
              </div>
              <div className="rep-actions">
                {due > 0 && (
                  <Link className="button-link" to={`/train?repertoire=${encodeURIComponent(rep.id)}`} aria-label={`Train ${rep.name}`}>
                    Train
                  </Link>
                )}
                <ConfirmButton
                  label="Delete"
                  ariaLabel={`Delete ${rep.name}`}
                  prompt={`Delete “${rep.name}” and its ${cards} ${cards === 1 ? 'card' : 'cards'}?`}
                  confirmLabel="Yes, delete"
                  onConfirm={async () => {
                    await repertoires.deleteRepertoire(rep.id);
                    log.info('ui.repertoire_deleted', `Repertoire "${rep.name}" deleted`, { repertoireId: rep.id, cards });
                    reload();
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- your lines ----------

function LineCard({ line, busy, onTrain }: { line: DetectedLine; busy: boolean; onTrain: () => void }) {
  const title = line.name ?? line.family;
  const moves = mainLineOf(line.edges, 8);
  const warnings = [...line.edges].sort((a, b) => a.ply - b.ply).flatMap((e) => {
    const text = warningText(e);
    return text ? [text] : [];
  });
  const label = warnings.length > 0 ? `Train this line (fixes ${warnings.length} ${warnings.length === 1 ? 'move' : 'moves'})` : 'Train this line';
  return (
    <li className="line-card">
      <div className="line-head">
        <h4>{title}</h4>
        {line.eco && <span className="eco">{line.eco}</span>}
      </div>
      {moves.length > 0 && <p className="line-moves">{formatLine(moves)}</p>}
      <p className="muted line-stats">
        {line.games} {line.games === 1 ? 'game' : 'games'} · score {percent(line.results.score)}{' '}
        <span className="sample">
          ({line.results.wins}W {line.results.draws}D {line.results.losses}L)
        </span>
      </p>
      {warnings.map((w) => (
        <p key={w} className="engine-warning">
          <span aria-hidden="true">⚠ </span>
          {w}
        </p>
      ))}
      {warnings.length > 0 && (
        <p className="muted fix-note">
          Training this line replaces {warnings.length === 1 ? 'the flagged move' : `the ${warnings.length} flagged moves`} with the
          engine’s better move. The repertoire shows what changed.
        </p>
      )}
      <button type="button" onClick={onTrain} disabled={busy} aria-label={`${label}: ${title} as ${COLOR_NAMES[line.color]}`}>
        {busy ? 'Creating…' : label}
      </button>
    </li>
  );
}

function YourLines({ lines, create }: { lines: Load<Record<Color, DetectedLine[]>>; create: ReturnType<typeof useCreate> }) {
  const { builder } = useServices();
  return (
    <section className="panel" aria-labelledby="lines-heading">
      <h2 id="lines-heading">Your lines</h2>
      <p className="muted">What you actually play, from your games of the last 90 days.</p>
      <LoadMessage state={lines} what="your lines" />
      {lines.status === 'ready' && (
        <div className="color-columns">
          {COLORS.map((color) => {
            const list = lines.data[color];
            return (
              <section key={color} aria-labelledby={`lines-${color}`}>
                <h3 id={`lines-${color}`}>As {COLOR_NAMES[color]}</h3>
                {list.length === 0 ? (
                  <p className="muted">Not enough games as {COLOR_NAMES[color]} yet: a line needs at least 3 games.</p>
                ) : (
                  <ul className="line-list">
                    {list.map((line, i) => {
                      const key = `${color}:${i}`;
                      return (
                        <LineCard
                          key={key}
                          line={line}
                          busy={create.busy === key}
                          onTrain={() => void create.run(key, 'detected', () => builder.createFromDetected(line))}
                        />
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------- suggestions ----------

const KIND_TITLES: Record<OpeningSuggestion['kind'], string> = {
  most_played: 'Your most played',
  needs_work: 'Needs work',
  starter: 'Starter picks',
};
const KINDS: readonly OpeningSuggestion['kind'][] = ['most_played', 'needs_work', 'starter'];

function Suggestions({ state, create }: { state: Load<OpeningSuggestion[]>; create: ReturnType<typeof useCreate> }) {
  const { builder } = useServices();
  return (
    <section className="panel" aria-labelledby="suggest-heading">
      <h2 id="suggest-heading">Suggestions</h2>
      <LoadMessage state={state} what="suggestions" />
      {state.status === 'ready' &&
        KINDS.map((kind) => {
          const list = state.data.filter((s) => s.kind === kind);
          if (list.length === 0) return null;
          return (
            <section key={kind} aria-labelledby={`kind-${kind}`} className="suggest-group">
              <h3 id={`kind-${kind}`}>{KIND_TITLES[kind]}</h3>
              <ul className="suggest-list">
                {list.map((s, i) => {
                  const key = `${kind}:${i}`;
                  // Starter picks are catalog lines; the others come from the user's own games.
                  const source: RepertoireSource = kind === 'starter' ? 'catalog' : 'detected';
                  return (
                    <li key={key} className="suggest-item">
                      <div className="suggest-text">
                        <div className="line-head">
                          <h4>{s.name}</h4>
                          <span className="chip">as {COLOR_NAMES[s.color]}</span>
                          {s.eco && <span className="eco">{s.eco}</span>}
                        </div>
                        <p className="line-moves">{formatLine(s.startSan)}</p>
                        <p className="reason">{s.reason}</p>
                      </div>
                      <button
                        type="button"
                        disabled={create.busy === key}
                        aria-label={`Add ${s.name} as ${COLOR_NAMES[s.color]}`}
                        onClick={() =>
                          void create.run(key, source, () =>
                            builder.createFromOpening({ name: s.name, color: s.color, startSan: s.startSan, source }),
                          )
                        }
                      >
                        {create.busy === key ? 'Adding…' : 'Add'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
    </section>
  );
}

// ---------- search ----------

function SearchResult({ entry, busy, onAdd }: { entry: OpeningEntry; busy: boolean; onAdd: (color: Color) => void }) {
  const [color, setColor] = useState<Color>(() => colorOfLastMove(entry.sanMoves));
  const selectId = useId();
  return (
    <li className="search-result">
      <div className="suggest-text">
        <div className="line-head">
          <span className="eco">{entry.eco}</span>
          <h4>{entry.name}</h4>
        </div>
        <p className="line-moves">{formatLine(entry.sanMoves)}</p>
      </div>
      <div className="add-controls">
        <label htmlFor={selectId} className="visually-hidden">
          Play {entry.name} as
        </label>
        <select id={selectId} value={color} onChange={(e) => setColor(e.target.value as Color)}>
          <option value="white">as White</option>
          <option value="black">as Black</option>
        </select>
        <button type="button" disabled={busy} onClick={() => onAdd(color)} aria-label={`Add ${entry.name}`}>
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>
    </li>
  );
}

function Search({ create }: { create: ReturnType<typeof useCreate> }) {
  const { catalog, builder } = useServices();
  const [text, setText] = useState('');
  const [results, setResults] = useState<{ query: string; list: OpeningEntry[] } | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const query = text.trim();
    if (!query) {
      setResults(undefined);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      catalog.search(query, 20).then(
        (list) => {
          if (cancelled) return;
          setError(undefined);
          setResults({ query, list });
          log.debug('ui.opening_search', 'Searched openings', { length: query.length, results: list.length });
        },
        (err: unknown) => {
          if (cancelled) return;
          log.error('ui.opening_search_failed', 'Opening search failed', undefined, err);
          setError(errorText(err));
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [catalog, text]);

  return (
    <section className="panel" aria-labelledby="search-heading">
      <h2 id="search-heading">Search any opening</h2>
      <div className="field search-field">
        <label htmlFor="opening-search">Opening name or ECO code</label>
        <input
          id="opening-search"
          type="search"
          autoComplete="off"
          placeholder="e.g. Caro-Kann, London, B12"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="error">
          Search failed: {error}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {results ? `${results.list.length} ${results.list.length === 1 ? 'opening' : 'openings'} found` : ''}
      </p>
      {results && results.list.length === 0 && <p className="muted">No opening matches “{results.query}”.</p>}
      {results && results.list.length > 0 && (
        <ul className="search-results" aria-label="Search results">
          {results.list.map((entry) => {
            const key = `search:${entry.name}`;
            return (
              <SearchResult
                key={entry.name}
                entry={entry}
                busy={create.busy === key}
                onAdd={(color) =>
                  void create.run(key, 'catalog', () =>
                    builder.createFromOpening({ name: entry.name, color, startSan: entry.sanMoves, source: 'catalog' }),
                  )
                }
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- screen ----------

export function OpeningsScreen() {
  const { discovery, repertoires, training } = useServices();
  const create = useCreate();

  const [mine, reloadMine] = useLoad<RepertoireRow[]>(
    async () => {
      const reps = await repertoires.listRepertoires();
      return Promise.all(
        reps.map(async (rep) => {
          const [cards, summary] = await Promise.all([
            repertoires.listCards({ repertoireId: rep.id }),
            training.summary({ repertoireId: rep.id }),
          ]);
          return { rep, cards: cards.length, due: summary.dueNow };
        }),
      );
    },
    'ui.repertoires_failed',
    'your repertoires',
  );
  const [lines] = useLoad<Record<Color, DetectedLine[]>>(
    async () => {
      const [white, black] = await Promise.all([discovery.detectFromGames('white'), discovery.detectFromGames('black')]);
      return { white, black };
    },
    'ui.lines_failed',
    'your lines',
  );
  const [suggestions] = useLoad(() => discovery.suggestions(), 'ui.suggestions_failed', 'suggestions');

  return (
    <div className="stack openings-screen">
      <header>
        <h1>Openings</h1>
        <p className="muted">
          Build repertoires from what you play, from suggestions, or from any named opening. Each one becomes cards in{' '}
          <Link to="/train">Train</Link>.
        </p>
      </header>
      {create.error && (
        <p role="alert" className="error banner">
          {create.error}
        </p>
      )}
      <MyRepertoires state={mine} reload={reloadMine} />
      <YourLines lines={lines} create={create} />
      <Suggestions state={suggestions} create={create} />
      <Search create={create} />
    </div>
  );
}
