import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import { REPERTOIRE_COVERAGE, REPERTOIRE_MAX_MOVES } from '@/core/constants';
import type { BuildProgress } from '@/core/contracts';
import type { CurrentRatings } from '@/core/rules';
import type { Repertoire, RepertoireEdge, TimeClass, UncoveredReply } from '@/core/types';
import { useServices } from '../services';
import { MoveTree } from '../components/MoveTree';
import { ConfirmButton } from '../components/ConfirmButton';
import { COLOR_NAMES, SITE_NAMES, TIME_CLASS_NAMES, formatDate, moveNumberLabel } from '../lib/format';
import {
  BUILD_TIME_CLASSES,
  FALLBACK_RATING,
  START_EPD,
  START_FEN,
  buildTree,
  defaultTimeClass,
  epdOf,
  formatLine,
  isAbort,
  pathTo,
  percent,
  playSquares,
  playTyped,
  ratingFor,
  sideToMove,
  type PlayedMove,
  type RepertoireTree,
} from '../lib/openings';
import { getLogger } from '@/log';

const log = getLogger('ui');

const MIN_RATING = 400;
const MAX_RATING = 3200;

interface Data {
  rep: Repertoire;
  edges: RepertoireEdge[];
  uncovered: UncoveredReply[];
  cards: number;
  due: number;
}

type State = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: Data };

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

/** The last move of the repertoire's starting line, so a named opening opens where it starts. */
function startSelection(tree: RepertoireTree, startSan: readonly string[]): string | null {
  let epd = START_EPD;
  let selected: string | null = null;
  for (const san of startSan) {
    const move = tree.children.get(epd)?.find((m) => m.edge.san === san);
    if (!move) break;
    selected = move.edge.id;
    epd = move.edge.toEpd;
  }
  return selected;
}

// ---------- build panel ----------

function BuildPanel({ repId, onBuilt }: { repId: string; onBuilt: () => void }) {
  const { explorer, builder, repo } = useServices();
  const hasToken = explorer.hasToken();
  const [ratings, setRatings] = useState<CurrentRatings>(new Map());
  const [timeClass, setTimeClass] = useState<TimeClass>('blitz');
  const [rating, setRating] = useState(String(FALLBACK_RATING));
  const [progress, setProgress] = useState<BuildProgress | undefined>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | undefined>();
  const controller = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void repo.currentRatings().then((r) => {
      if (cancelled) return;
      const tc = defaultTimeClass(r);
      setRatings(r);
      setTimeClass(tc);
      setRating(String(ratingFor(r, tc)?.rating ?? FALLBACK_RATING));
    });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  // Leaving the screen stops a running build.
  useEffect(() => () => controller.current?.abort(), []);

  const source = ratingFor(ratings, timeClass);

  const onTimeClass = (tc: TimeClass) => {
    setTimeClass(tc);
    const r = ratingFor(ratings, tc);
    if (r) setRating(String(r.rating));
  };

  const start = async (event: FormEvent) => {
    event.preventDefault();
    const value = Number(rating);
    if (!Number.isFinite(value) || value < MIN_RATING || value > MAX_RATING) {
      setMessage({ kind: 'error', text: `Enter a rating between ${MIN_RATING} and ${MAX_RATING}.` });
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setMessage(undefined);
    setProgress({ done: 0, total: 1, step: 'Starting…' });
    log.info('ui.build_started', 'Building repertoire lines', { repertoireId: repId, rating: value, timeClass });
    try {
      const result = await builder.extend(repId, {
        rating: Math.round(value),
        timeClass,
        signal: abort.signal,
        onProgress: (p) => setProgress(p),
      });
      log.info('ui.build_finished', 'Repertoire lines built', { repertoireId: repId, ...result });
      setMessage({
        kind: 'ok',
        text:
          result.added === 0
            ? 'The lines are already complete to this depth. Nothing was added.'
            : `Added ${result.added} ${result.added === 1 ? 'move' : 'moves'} (${result.explorerCalls} explorer ${result.explorerCalls === 1 ? 'request' : 'requests'}).`,
      });
    } catch (err) {
      if (isAbort(err, abort.signal)) {
        log.info('ui.build_cancelled', 'Build cancelled; moves added so far are kept', { repertoireId: repId });
        setMessage({ kind: 'ok', text: 'Build cancelled. Moves added before the cancel are kept.' });
      } else {
        log.error('ui.build_failed', 'Building lines failed', { repertoireId: repId }, err);
        setMessage({ kind: 'error', text: `Building lines failed: ${errorText(err)}` });
      }
    } finally {
      controller.current = undefined;
      setRunning(false);
      setProgress(undefined);
      onBuilt();
    }
  };

  return (
    <section className="panel" aria-labelledby="build-heading">
      <h2 id="build-heading">Build lines</h2>
      <p className="muted">
        Fills the tree up to {REPERTOIRE_MAX_MOVES} moves deep and keeps every move you already have. Opponent replies are
        added, most played first, until they cover {percent(REPERTOIRE_COVERAGE)} of games at the rating below; where your
        move is missing, the most played good move is suggested.
      </p>
      {!hasToken ? (
        <div className="cta" role="note">
          <p>
            <strong>A Lichess token is needed.</strong> Building lines asks the Lichess opening explorer, which only answers
            requests with your personal token. It is free and takes a minute.
          </p>
          <Link className="button-link primary" to="/">
            Add your token in Connect
          </Link>
        </div>
      ) : (
        <form className="build-form" onSubmit={start} noValidate>
          <div className="field">
            <label htmlFor="build-time-class">Time control</label>
            <select
              id="build-time-class"
              value={timeClass}
              disabled={running}
              onChange={(e) => onTimeClass(e.target.value as TimeClass)}
            >
              {BUILD_TIME_CLASSES.map((tc) => (
                <option key={tc} value={tc}>
                  {TIME_CLASS_NAMES[tc]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="build-rating">Opponents at this rating</label>
            <input
              id="build-rating"
              type="number"
              inputMode="numeric"
              min={MIN_RATING}
              max={MAX_RATING}
              step={50}
              value={rating}
              disabled={running}
              aria-describedby="build-rating-help"
              onChange={(e) => setRating(e.target.value)}
            />
            <span id="build-rating-help" className="hint">
              {source
                ? `Your ${SITE_NAMES[source.site]} ${TIME_CLASS_NAMES[timeClass].toLowerCase()} rating. Replies come from games of players around it.`
                : 'No rating found for this time control. Replies come from games of players around this rating.'}
            </span>
          </div>
          {!running && (
            <button type="submit" className="primary">
              Build lines
            </button>
          )}
        </form>
      )}
      {running && progress && (
        <div className="build-progress" role="status" aria-live="polite">
          <progress className="queue-progress" value={progress.done} max={Math.max(progress.total, 1)} aria-label="Build progress" />
          <p>
            {progress.step} · {progress.done} of {progress.total} positions
          </p>
          <button type="button" onClick={() => controller.current?.abort()}>
            Cancel
          </button>
        </div>
      )}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'ok'}>
          {message.text}
        </p>
      )}
    </section>
  );
}

// ---------- position editor ----------

function NoteEditor({ edge, onSave }: { edge: RepertoireEdge; onSave: (note: string | null) => Promise<void> }) {
  const [text, setText] = useState(edge.note ?? '');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setText(edge.note ?? '');
    setSaved(false);
  }, [edge.id, edge.note]);
  const id = `note-${edge.id}`;
  return (
    <form
      className="note-form"
      onSubmit={async (e) => {
        e.preventDefault();
        await onSave(text.trim() ? text.trim() : null);
        setSaved(true);
      }}
    >
      <label htmlFor={id}>
        Note on {moveNumberLabel(edge.ply)} {edge.san}
      </label>
      <textarea id={id} rows={2} value={text} placeholder="The idea behind the move, in your words" onChange={(e) => {
        setText(e.target.value);
        setSaved(false);
      }} />
      <div className="button-row">
        <button type="submit" disabled={text.trim() === (edge.note ?? '')}>
          Save note
        </button>
        {saved && (
          <span role="status" className="ok">
            Saved.
          </span>
        )}
      </div>
    </form>
  );
}

// ---------- screen ----------

export function RepertoireScreen() {
  const { id = '' } = useParams();
  const { repertoires, builder, training } = useServices();
  const [state, setState] = useState<State>({ status: 'loading' });
  /** undefined until the user picks a position: then the end of the starting line is shown. */
  const [picked, setSelectedId] = useState<string | null | undefined>(undefined);
  const [typed, setTyped] = useState('');
  const [editError, setEditError] = useState<string | undefined>();
  const [pendingReplace, setPendingReplace] = useState<{ fen: string; played: PlayedMove; old: RepertoireEdge } | undefined>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rep = await repertoires.getRepertoire(id);
      if (!rep) {
        setState({ status: 'missing' });
        return;
      }
      const [edges, uncovered, cards, summary] = await Promise.all([
        repertoires.listEdges(id),
        repertoires.listUncovered(id),
        repertoires.listCards({ repertoireId: id }),
        training.summary({ repertoireId: id }),
      ]);
      setState({ status: 'ready', data: { rep, edges, uncovered, cards: cards.length, due: summary.dueNow } });
    } catch (err) {
      log.error('ui.repertoire_load_failed', 'Could not load the repertoire', { repertoireId: id }, err);
      setState({ status: 'error', message: errorText(err) });
    }
  }, [repertoires, training, id]);

  useEffect(() => {
    setState({ status: 'loading' });
    setSelectedId(undefined);
    void load();
  }, [load]);

  const data = state.status === 'ready' ? state.data : undefined;
  const tree = useMemo(() => buildTree(data?.edges ?? []), [data?.edges]);

  const selectedId = picked === undefined ? (data ? startSelection(tree, data.rep.startSan) : null) : picked;
  const selected = selectedId ? tree.byId.get(selectedId) : undefined;
  // A move that was just removed falls back to the start position.
  useEffect(() => {
    if (data && selectedId && !tree.byId.has(selectedId)) setSelectedId(null);
  }, [data, tree, selectedId]);

  if (state.status === 'loading') return <p className="muted">Loading repertoire…</p>;
  if (state.status === 'error')
    return (
      <p role="alert" className="error">
        Could not load the repertoire: {state.message}
      </p>
    );
  if (state.status === 'missing' || !data)
    return (
      <section className="panel empty">
        <h1>Repertoire not found</h1>
        <p>
          <Link to="/openings">Back to Openings</Link>
        </p>
      </section>
    );

  const { rep } = data;
  const fen = selected?.toFen ?? START_FEN;
  const epd = epdOf(fen);
  const userTurn = sideToMove(fen) === rep.color;
  const here = tree.children.get(epd) ?? [];
  const userMove = here.find((m) => m.edge.side === 'user');
  const replies = here.filter((m) => m.edge.side === 'opponent');
  const path = selectedId ? (pathTo(tree, selectedId) ?? []) : [];

  const selectWhere = async (fromEpd: string, uci: string) => {
    const edges = await repertoires.listEdges(id);
    const added = edges.find((e) => e.fromEpd === fromEpd && e.uci === uci);
    await load();
    if (added) setSelectedId(added.id);
  };

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(true);
    setEditError(undefined);
    try {
      await action();
    } catch (err) {
      log.error('ui.repertoire_edit_failed', `Could not ${what}`, { repertoireId: id }, err);
      setEditError(`Could not ${what}: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const applyMove = (played: PlayedMove) => {
    setPendingReplace(undefined);
    const existing = here.find((m) => m.edge.uci === played.uci);
    if (existing) {
      setSelectedId(existing.edge.id);
      return;
    }
    if (userTurn) {
      if (userMove) {
        setPendingReplace({ fen, played, old: userMove.edge });
        return;
      }
      void run('set your move', async () => {
        await builder.setUserMove(id, fen, played.san);
        log.info('ui.repertoire_move_set', 'Your move set', { repertoireId: id, ply: path.length + 1 });
        await selectWhere(epd, played.uci);
      });
      return;
    }
    void run('add the reply', async () => {
      await builder.addOpponentMove(id, fen, played.san);
      log.info('ui.repertoire_reply_added', 'Opponent reply added', { repertoireId: id, ply: path.length + 1 });
      await selectWhere(epd, played.uci);
    });
  };

  const onTyped = (event: FormEvent) => {
    event.preventDefault();
    const played = playTyped(fen, typed);
    if (!played) {
      setEditError(`“${typed.trim()}” is not a legal move in this position.`);
      return;
    }
    setTyped('');
    applyMove(played);
  };

  const squareStyles: Record<string, CSSProperties> = {};
  if (selected) {
    const uci = selected.edge.uci;
    squareStyles[uci.slice(0, 2)] = { background: 'var(--last-move)' };
    squareStyles[uci.slice(2, 4)] = { background: 'var(--last-move)' };
  }

  const positionTitle = selected ? `After ${moveNumberLabel(selected.edge.ply)} ${selected.edge.san}` : 'Start position';

  return (
    <div className="repertoire">
      <header className="repertoire-header">
        <p className="crumbs">
          <Link to="/openings">Openings</Link> /
        </p>
        <h1>{rep.name}</h1>
        <p className="muted">
          <span className={`color-dot ${rep.color}`} aria-hidden="true" /> You play {COLOR_NAMES[rep.color]} · {data.cards}{' '}
          {data.cards === 1 ? 'card' : 'cards'} · {data.due} due ·{' '}
          <Link to={`/train?repertoire=${encodeURIComponent(rep.id)}`}>Train this repertoire</Link>
        </p>
      </header>

      <div className="repertoire-board-area">
        <div className="board solo-board" role="group" aria-label={`Board: ${positionTitle}`} data-orientation={rep.color}>
          <Chessboard
            options={{
              id: 'repertoire-board',
              position: fen,
              boardOrientation: rep.color,
              allowDragging: !busy,
              allowDrawingArrows: false,
              animationDurationInMs: 150,
              squareStyles,
              onPieceDrop: ({ sourceSquare, targetSquare }) => {
                if (!targetSquare) return false;
                const played = playSquares(fen, sourceSquare, targetSquare);
                if (!played) return false;
                applyMove(played);
                return true;
              },
            }}
          />
        </div>
        <section className="panel position-panel" aria-labelledby="position-heading">
          <h2 id="position-heading">{positionTitle}</h2>
          {path.length > 0 && <p className="line-moves">{formatLine(path)}</p>}
          {userTurn ? (
            <p>
              {userMove ? (
                <>
                  Your move here: <strong className="user-move-text">{userMove.edge.san}</strong>.{' '}
                  <span className="muted">Play another move on the board to replace it.</span>
                </>
              ) : (
                <>
                  <strong>No move chosen yet.</strong> <span className="muted">Play your move on the board, or use Build lines.</span>
                </>
              )}
            </p>
          ) : replies.length > 0 ? (
            <p>
              Opponent replies:{' '}
              {replies.map((m, i) => (
                <span key={m.edge.id}>
                  {i > 0 && ', '}
                  <strong>{m.edge.san}</strong>
                  {m.edge.share !== undefined && ` (${percent(m.edge.share)})`}
                </span>
              ))}
              . <span className="muted">Play a move on the board to add another reply.</span>
            </p>
          ) : (
            <p>
              <strong>No opponent replies yet.</strong>{' '}
              <span className="muted">Play a reply on the board to add it, or use Build lines.</span>
            </p>
          )}
          {pendingReplace && (
            <div className="inline-confirm" role="group" aria-label="Replace your move">
              <span>
                Replace {pendingReplace.old.san} with {pendingReplace.played.san}? The moves after {pendingReplace.old.san} are
                removed.
              </span>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  const { fen: at, played } = pendingReplace;
                  setPendingReplace(undefined);
                  void run('replace your move', async () => {
                    await builder.setUserMove(id, at, played.san);
                    log.info('ui.repertoire_move_set', 'Your move replaced', { repertoireId: id, ply: path.length + 1 });
                    await selectWhere(epdOf(at), played.uci);
                  });
                }}
              >
                Replace
              </button>
              <button type="button" onClick={() => setPendingReplace(undefined)}>
                Cancel
              </button>
            </div>
          )}
          <form className="typed-move" onSubmit={onTyped}>
            <label htmlFor="repertoire-typed">{userTurn ? 'Type your move' : 'Type an opponent reply'} (SAN)</label>
            <div className="button-row">
              <input
                id="repertoire-typed"
                autoComplete="off"
                spellCheck={false}
                placeholder={userTurn ? 'e.g. Nf3' : 'e.g. e5'}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
              <button type="submit" disabled={busy || !typed.trim()}>
                {userTurn ? 'Set move' : 'Add reply'}
              </button>
            </div>
          </form>
          {editError && (
            <p role="alert" className="error">
              {editError}
            </p>
          )}
          {selected && (
            <div className="selected-move">
              <h3>
                {moveNumberLabel(selected.edge.ply)} {selected.edge.san}{' '}
                <span className="muted">({selected.edge.side === 'user' ? 'your move' : 'opponent'})</span>
              </h3>
              <NoteEditor
                edge={selected.edge}
                onSave={(note) =>
                  run('save the note', async () => {
                    await builder.setNote(selected.edge.id, note);
                    await load();
                  })
                }
              />
              <ConfirmButton
                label="Remove move"
                ariaLabel={`Remove ${moveNumberLabel(selected.edge.ply)} ${selected.edge.san}`}
                prompt={`Remove ${moveNumberLabel(selected.edge.ply)} ${selected.edge.san} and every move after it?`}
                confirmLabel="Yes, remove"
                onConfirm={() =>
                  run('remove the move', async () => {
                    const parent = selected.edge.fromEpd;
                    await builder.removeMove(selected.edge.id);
                    log.info('ui.repertoire_move_removed', 'Move removed', { repertoireId: id, ply: selected.edge.ply });
                    // Select the move that led to the removed one.
                    const before = data.edges.find((e) => e.toEpd === parent);
                    setSelectedId(before?.id ?? null);
                    await load();
                  })
                }
              />
            </div>
          )}
        </section>
      </div>

      <div className="repertoire-side">
        <section className="panel" aria-labelledby="tree-heading">
          <h2 id="tree-heading">Moves</h2>
          <p className="muted tree-legend">
            <span className="tree-move tree-user legend-chip">Your moves</span> are trained; opponent moves show how often they are
            played.
          </p>
          {data.edges.length === 0 ? (
            <p className="muted">No moves yet. Play the first move on the board or use Build lines.</p>
          ) : (
            <MoveTree tree={tree} selectedId={selectedId ?? null} onSelect={setSelectedId} />
          )}
        </section>

        {data.uncovered.length > 0 && (
          <section className="panel" aria-labelledby="uncovered-heading">
            <h2 id="uncovered-heading">Replies seen in your games</h2>
            <p className="muted">Opponents played these against you, and the repertoire has no answer yet.</p>
            <ul className="uncovered-list">
              {data.uncovered.map((u) => {
                const parent = data.edges.find((e) => e.toEpd === u.fromEpd);
                return (
                  <li key={u.id}>
                    <span>
                      <strong>
                        {moveNumberLabel(u.ply)} {u.san}
                      </strong>{' '}
                      <span className="muted">
                        · {u.count} {u.count === 1 ? 'game' : 'games'}, last {formatDate(u.seenAt)}
                      </span>
                    </span>
                    <span className="button-row">
                      {parent && (
                        <button type="button" onClick={() => setSelectedId(parent.id)} aria-label={`Show the position before ${u.san}`}>
                          Show
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Add ${moveNumberLabel(u.ply)} ${u.san} to repertoire`}
                        onClick={() =>
                          void run('add the reply', async () => {
                            await builder.addOpponentMove(id, u.fromFen, u.san);
                            await repertoires.deleteUncovered([u.id]);
                            log.info('ui.uncovered_added', 'Reply from a game added', { repertoireId: id, ply: u.ply });
                            const played = playTyped(u.fromFen, u.san);
                            if (played) await selectWhere(u.fromEpd, played.uci);
                            else await load();
                          })
                        }
                      >
                        Add to repertoire
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <BuildPanel repId={rep.id} onBuilt={() => void load()} />
      </div>
    </div>
  );
}
