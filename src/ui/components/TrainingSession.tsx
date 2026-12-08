import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { ReviewOutcome, TrainingSummary } from '@/core/contracts';
import type { Color, Repertoire, RepertoireEdge, TrainingCard } from '@/core/types';
import { useServices } from '../services';
import { buildPositions } from '../lib/chess';
import { COLOR_NAMES, formatDate } from '../lib/format';
import { moveText, replacedText } from '../lib/learn';
import { formatDueIn, formatLine, playSquares, playTyped, sideToMove, targetsFrom, type PlayedMove } from '../lib/openings';
import { OriginTag, VerdictLine } from './MoveFacts';
import { getLogger } from '@/log';

const log = getLogger('ui');

/** Per ply when the line is replayed up to the card's position. */
export const REPLAY_STEP_MS = 110;
/** How long a correct answer without an explanation stays on screen before the next card. */
export const CORRECT_ADVANCE_MS = 700;
const SESSION_LIMIT = 100;

// SVG arrow colors cannot read CSS variables reliably, so this one is fixed.
const EXPECTED_ARROW_COLOR = 'rgba(21, 128, 61, 0.85)';

type Answer =
  | { kind: 'idle' }
  | { kind: 'checking'; played: PlayedMove }
  | { kind: 'correct'; played: PlayedMove; outcome: ReviewOutcome }
  | { kind: 'playable'; played: PlayedMove; outcome: ReviewOutcome }
  | { kind: 'wrong'; played: PlayedMove; outcome: ReviewOutcome };

interface Session {
  cards: TrainingCard[];
  index: number;
  answered: number;
  correct: number;
  playable: number;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function CardSummary({ summary, repName }: { summary: TrainingSummary; repName?: string }) {
  return (
    <section className="panel" aria-labelledby="train-summary-heading">
      <h2 id="train-summary-heading">{repName ? `Cards in ${repName}` : 'Your cards'}</h2>
      <dl className="stat-row train-stats">
        <div>
          <dt>Due now</dt>
          <dd data-testid="due-now">{summary.dueNow}</dd>
        </div>
        <div>
          <dt>New today</dt>
          <dd>{summary.newToday}</dd>
        </div>
        <div>
          <dt>Learning</dt>
          <dd>{summary.learning}</dd>
        </div>
        <div>
          <dt>Review</dt>
          <dd>{summary.review}</dd>
        </div>
      </dl>
    </section>
  );
}

// ---------- drill ----------

interface DrillProps {
  card: TrainingCard;
  repertoire?: Repertoire;
  /** The repertoire's move at the card's position: origin, note and what it replaced. */
  edge?: RepertoireEdge;
  left: number;
  onAnswered: (outcome: ReviewOutcome) => void;
  onNext: () => void;
}

function Drill({ card, repertoire, edge, left, onAnswered, onNext }: DrillProps) {
  const { training } = useServices();
  const color: Color = repertoire?.color ?? sideToMove(card.fromFen);
  const positions = useMemo(() => buildPositions(card.lineSan), [card.lineSan]);
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? card.lineSan.length : 0));
  const [answer, setAnswer] = useState<Answer>({ kind: 'idle' });
  const [usedHint, setUsedHint] = useState(false);
  const [typed, setTyped] = useState('');
  const [inputError, setInputError] = useState<string | undefined>();
  const [picked, setPicked] = useState<string | undefined>();
  const nextRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const ply = card.lineSan.length + 1;

  // Replays the line quickly so the user sees how the position arose.
  const replaying = shown < card.lineSan.length;
  useEffect(() => {
    if (!replaying) return;
    const timer = setTimeout(() => setShown((s) => s + 1), REPLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [replaying, shown]);

  // A correct answer with an explanation waits for Next so the idea can be read.
  const autoAdvance = answer.kind === 'correct' && !answer.outcome.why;
  const waitsForNext = answer.kind === 'wrong' || answer.kind === 'playable' || (answer.kind === 'correct' && !autoAdvance);

  useEffect(() => {
    if (waitsForNext) nextRef.current?.focus();
  }, [waitsForNext]);

  useEffect(() => {
    if (!autoAdvance) return;
    const timer = setTimeout(onNext, CORRECT_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [autoAdvance, onNext]);

  // Keyboard users keep their place: the new card focuses the move input if focus was in the drill.
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body && panelRef.current?.contains(active)) inputRef.current?.focus();
    // Runs once per card (the component is keyed by card id).
  }, []);

  const locked = answer.kind !== 'idle';

  const submit = async (played: PlayedMove) => {
    if (locked) return;
    setShown(card.lineSan.length);
    setPicked(undefined);
    setInputError(undefined);
    setAnswer({ kind: 'checking', played });
    try {
      const outcome = await training.review(card.id, played.san, { usedHint });
      const kind = outcome.correct ? 'correct' : outcome.playable ? 'playable' : 'wrong';
      log.info('ui.drill_answered', `Drill answered: ${kind}`, {
        cardId: card.id,
        correct: outcome.correct,
        playable: outcome.playable === true,
        grade: outcome.grade,
        usedHint,
      });
      setAnswer({ kind, played, outcome });
      onAnswered(outcome);
    } catch (err) {
      log.error('ui.drill_review_failed', 'Could not save the answer', { cardId: card.id }, err);
      setAnswer({ kind: 'idle' });
      setInputError(`Could not save the answer: ${errorText(err)}`);
    }
  };

  const onTyped = (event: FormEvent) => {
    event.preventDefault();
    if (!typed.trim()) return;
    const played = playTyped(card.fromFen, typed);
    if (!played) {
      setInputError(`“${typed.trim()}” is not a legal move here.`);
      return;
    }
    setTyped('');
    void submit(played);
  };

  const ownPiece = (pieceType: string | undefined) => Boolean(pieceType && pieceType[0] === (color === 'white' ? 'w' : 'b'));

  const onSquareClick = (square: string, pieceType: string | undefined) => {
    if (locked) return;
    if (picked && picked !== square && !ownPiece(pieceType)) {
      const played = playSquares(card.fromFen, picked, square);
      if (played) void submit(played);
      else setPicked(undefined);
      return;
    }
    setPicked(ownPiece(pieceType) && picked !== square ? square : undefined);
  };

  const expectedFrom = card.expectedUci.slice(0, 2);
  const expectedTo = card.expectedUci.slice(2, 4);
  let fen = replaying ? (positions[shown]?.fen ?? card.fromFen) : card.fromFen;
  if (answer.kind === 'correct' || answer.kind === 'checking') fen = answer.played.fen;

  const squareStyles: Record<string, CSSProperties> = {};
  if (answer.kind === 'correct') {
    squareStyles[answer.played.from] = { background: 'var(--correct-bg)' };
    squareStyles[answer.played.to] = { background: 'var(--correct-bg)' };
  } else if (answer.kind === 'wrong') {
    squareStyles[answer.played.from] = { background: 'var(--wrong-bg)' };
    squareStyles[answer.played.to] = { background: 'var(--wrong-bg)' };
  } else if (answer.kind === 'playable') {
    squareStyles[answer.played.from] = { background: 'var(--playable-bg)' };
    squareStyles[answer.played.to] = { background: 'var(--playable-bg)' };
  } else {
    if (usedHint) squareStyles[expectedFrom] = { boxShadow: 'inset 0 0 0 4px var(--hint-ring)', background: 'var(--hint-bg)' };
    if (picked) {
      squareStyles[picked] = { background: 'var(--last-move)' };
      for (const t of targetsFrom(card.fromFen, picked)) squareStyles[t] = { boxShadow: 'inset 0 0 0 3px var(--last-move)' };
    }
  }

  const lastMove = card.lineSan.length > 0 ? card.lineSan[card.lineSan.length - 1] : undefined;
  const prompt = lastMove
    ? `After ${formatLine(card.lineSan.slice(-1), card.lineSan.length)}, find your move as ${COLOR_NAMES[color]}.`
    : `Find your first move as ${COLOR_NAMES[color]}.`;
  const why = answer.kind === 'idle' || answer.kind === 'checking' ? undefined : (answer.outcome.why ?? edge?.note);
  const replaced = edge ? replacedText(edge) : undefined;

  return (
    <section className="panel drill" ref={panelRef} aria-labelledby="drill-heading">
      <header className="drill-header">
        <h2 id="drill-heading">{repertoire?.name ?? 'Repertoire'}</h2>
        <span className="muted" data-testid="cards-left">
          {left} {left === 1 ? 'card' : 'cards'} left
        </span>
        {card.missedInGameAt !== undefined && (
          <span className="tag tag-missed" title={`Missed on ${formatDate(card.missedInGameAt)}`}>
            Missed in a game
          </span>
        )}
        {edge && <OriginTag origin={edge.origin} />}
      </header>
      <p className="line-moves" aria-label="Line so far">
        {card.lineSan.length ? formatLine(card.lineSan) : 'Starting position'}
      </p>
      <div className="drill-body">
        <div className="board solo-board" role="group" aria-label="Training board" data-orientation={color}>
          <Chessboard
            options={{
              id: 'drill-board',
              position: fen,
              boardOrientation: color,
              allowDragging: !locked,
              allowDrawingArrows: false,
              animationDurationInMs: replaying ? Math.min(90, REPLAY_STEP_MS - 10) : 150,
              squareStyles,
              arrows:
                answer.kind === 'wrong' || answer.kind === 'playable'
                  ? [{ startSquare: expectedFrom, endSquare: expectedTo, color: EXPECTED_ARROW_COLOR }]
                  : [],
              canDragPiece: ({ piece }) => !locked && ownPiece(piece.pieceType),
              onPieceDrop: ({ sourceSquare, targetSquare }) => {
                if (locked || !targetSquare) return false;
                const played = playSquares(card.fromFen, sourceSquare, targetSquare);
                if (!played) return false;
                void submit(played);
                return true;
              },
              onSquareClick: ({ square, piece }) => onSquareClick(square, piece?.pieceType),
            }}
          />
        </div>
        <div className="drill-side">
          <p className="drill-prompt">{prompt}</p>
          <div aria-live="polite" className="drill-feedback">
            {answer.kind === 'checking' && (
              <p role="status" className="thinking">
                Checking your move…
              </p>
            )}
            {answer.kind === 'correct' && (
              <div className="feedback-correct-box">
                <p className="feedback-correct">
                  <span aria-hidden="true">✓ </span>Correct: {answer.played.san}
                  {usedHint ? ' (with a hint)' : ''}.
                </p>
                {why && <p className="why-text">{why}</p>}
              </div>
            )}
            {answer.kind === 'playable' && (
              <div className="practice-feedback feedback-playable">
                <p className="feedback-title">
                  Playable — your repertoire plays <strong>{moveText(ply, answer.outcome.expectedSan)}</strong>.
                </p>
                <p className="muted">Not counted as a mistake: the engine finds {answer.played.san} fine too.</p>
                {replaced && <p className="replaced-note">{replaced}</p>}
                {why && <p className="why-text">{why}</p>}
                {answer.outcome.verdict && <VerdictLine verdict={answer.outcome.verdict} ply={ply} />}
              </div>
            )}
            {answer.kind === 'wrong' && (
              <div className="feedback-wrong">
                <p>
                  <span aria-hidden="true">✗ </span>Not this time. You played {answer.played.san}; your repertoire move is{' '}
                  <strong>{answer.outcome.expectedSan}</strong>.
                </p>
                {answer.outcome.verdict && <VerdictLine verdict={answer.outcome.verdict} ply={ply} />}
                {replaced && <p className="replaced-note">{replaced}</p>}
                {why && (
                  <p className="drill-note">
                    <strong>{answer.outcome.why ? 'Why:' : 'Your note:'}</strong> {why}
                  </p>
                )}
              </div>
            )}
            {usedHint && answer.kind === 'idle' && <p className="hint-text">Hint: move the piece on {expectedFrom}.</p>}
          </div>
          {waitsForNext ? (
            <button type="button" className="primary" ref={nextRef} onClick={onNext}>
              Next
            </button>
          ) : (
            <>
              <form className="typed-move" onSubmit={onTyped}>
                <label htmlFor="drill-typed">Or type your move (SAN)</label>
                <div className="button-row">
                  <input
                    id="drill-typed"
                    ref={inputRef}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="e.g. Nf3"
                    value={typed}
                    disabled={locked}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                  <button type="submit" disabled={locked || !typed.trim()}>
                    Play
                  </button>
                </div>
              </form>
              <button type="button" onClick={() => setUsedHint(true)} disabled={locked || usedHint}>
                Hint
              </button>
            </>
          )}
          {inputError && (
            <p role="alert" className="error">
              {inputError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------- session ----------

/** Due cards one after another, for every repertoire or one; used by /train and the Review tab. */
export function TrainingSession({ repertoireId, showSummary = true }: { repertoireId?: string; showSummary?: boolean }) {
  const { training, repertoires } = useServices();
  const [summary, setSummary] = useState<TrainingSummary | undefined>();
  const [reps, setReps] = useState<Map<string, Repertoire>>(new Map());
  const [session, setSession] = useState<Session | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [edges, setEdges] = useState<Map<string, RepertoireEdge[]>>(new Map());

  const refreshSummary = useCallback(async () => {
    setSummary(await training.summary({ repertoireId }));
  }, [training, repertoireId]);

  const start = useCallback(async () => {
    setError(undefined);
    try {
      const [s, cards, list] = await Promise.all([
        training.summary({ repertoireId }),
        training.dueCards({ repertoireId, limit: SESSION_LIMIT }),
        repertoires.listRepertoires(),
      ]);
      setSummary(s);
      setReps(new Map(list.map((r) => [r.id, r])));
      setSession({ cards, index: 0, answered: 0, correct: 0, playable: 0 });
      if (cards.length) log.info('ui.drill_started', 'Training session started', { cards: cards.length, repertoireId });
    } catch (err) {
      log.error('ui.train_load_failed', 'Could not load the training cards', { repertoireId }, err);
      setError(errorText(err));
    }
  }, [training, repertoires, repertoireId]);

  useEffect(() => {
    setSession(undefined);
    void start();
  }, [start]);

  const card = session ? session.cards[session.index] : undefined;

  // Origins and notes live on the repertoire's edges; fetch each repertoire's once.
  useEffect(() => {
    if (!card || edges.has(card.repertoireId)) return;
    let cancelled = false;
    void repertoires.listEdges(card.repertoireId).then((list) => {
      if (!cancelled) setEdges((prev) => new Map(prev).set(card.repertoireId, list));
    });
    return () => {
      cancelled = true;
    };
  }, [card, edges, repertoires]);

  const onAnswered = useCallback(
    (outcome: ReviewOutcome) => {
      setSession(
        (s) =>
          s && {
            ...s,
            answered: s.answered + 1,
            correct: s.correct + (outcome.correct ? 1 : 0),
            playable: s.playable + (outcome.playable ? 1 : 0),
          },
      );
      void refreshSummary();
    },
    [refreshSummary],
  );
  const onNext = useCallback(() => setSession((s) => s && { ...s, index: s.index + 1 }), []);

  const finished = session !== undefined && session.cards.length > 0 && !card;
  useEffect(() => {
    if (finished)
      log.info('ui.drill_finished', 'Training session finished', {
        answered: session.answered,
        correct: session.correct,
        playable: session.playable,
      });
    // Logged once when the session runs out of cards.
  }, [finished]);

  const rep = repertoireId ? reps.get(repertoireId) : undefined;
  const edge = card ? edges.get(card.repertoireId)?.find((e) => e.fromEpd === card.fromEpd && e.side === 'user') : undefined;

  return (
    <>
      {error && (
        <p role="alert" className="error">
          Could not load your cards: {error}
        </p>
      )}
      {showSummary && summary && <CardSummary summary={summary} repName={rep?.name} />}

      {card && session && (
        <Drill
          key={`${card.id}:${session.index}`}
          card={card}
          repertoire={reps.get(card.repertoireId)}
          edge={edge}
          left={session.cards.length - session.index}
          onAnswered={onAnswered}
          onNext={onNext}
        />
      )}

      {finished && (
        <section className="panel empty" role="status">
          <h2>Session complete</h2>
          <p>
            {session.correct} of {session.answered} correct
            {session.playable > 0 ? `, ${session.playable} playable` : ''}.
            {summary && summary.dueNow > 0 ? ` ${summary.dueNow} more ${summary.dueNow === 1 ? 'card is' : 'cards are'} due.` : ''}
          </p>
          <button type="button" className="primary" onClick={() => void start()}>
            {summary && summary.dueNow > 0 ? 'Keep training' : 'Check for due cards'}
          </button>
        </section>
      )}

      {session && session.cards.length === 0 && summary && (
        <section className="panel empty">
          {summary.total === 0 ? (
            <>
              <h2>No cards yet</h2>
              <p>
                Cards come from your repertoires. <Link to="/openings">Create one in Openings</Link>.
              </p>
            </>
          ) : (
            <>
              <h2>All done for now</h2>
              <p>{summary.nextDue ? `The next card is due ${formatDueIn(summary.nextDue, Date.now())}.` : 'No cards are scheduled.'}</p>
              <p>
                <Link to="/openings">Add more lines</Link>
              </p>
            </>
          )}
        </section>
      )}
    </>
  );
}
