import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Chessboard } from 'react-chessboard';
import type { PracticeCheck } from '@/core/contracts';
import type { Repertoire, RepertoireEdge } from '@/core/types';
import { useServices } from '../services';
import { buildPositions } from '../lib/chess';
import { COLOR_NAMES } from '../lib/format';
import { hasUserMove, moveText, replacedText } from '../lib/learn';
import { START_FEN, formatLine, isAbort, playSquares, playTyped, sideToMove, targetsFrom, type PlayedMove } from '../lib/openings';
import { OriginTag, VerdictLine, WhyDetails } from './MoveFacts';
import { getLogger } from '@/log';

const log = getLogger('ui');

/** Pause before the app answers a repertoire move, so the user sees their move land. */
export const OPPONENT_REPLY_MS = 400;

// SVG arrow colors cannot read CSS variables reliably, so this one is fixed.
const EXPECTED_ARROW_COLOR = 'rgba(21, 128, 61, 0.85)';

type Phase = 'starting' | 'user' | 'thinking' | 'opponent' | 'review' | 'complete' | 'empty' | 'error';

interface Feedback {
  check: PracticeCheck;
  played: PlayedMove;
  ply: number;
  /** Mistakes: the repertoire move was revealed with "Show move". */
  shown?: boolean;
}

interface Tally {
  right: number;
  playable: number;
  mistakes: number;
}

const NO_TALLY: Tally = { right: 0, playable: 0, mistakes: 0 };
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');
const fenOf = (sans: readonly string[]) => buildPositions(sans).at(-1)?.fen ?? START_FEN;

function CoverageBar({ coverage }: { coverage?: { practiced: number; total: number } }) {
  if (!coverage || coverage.total === 0) return null;
  return (
    <div className="coverage">
      <label htmlFor="practice-coverage">
        Opponent replies practiced: {coverage.practiced} of {coverage.total}
      </label>
      <progress id="practice-coverage" className="queue-progress" value={coverage.practiced} max={coverage.total} />
    </div>
  );
}

function FeedbackView({ feedback, onRetry, onShow, onContinue }: { feedback: Feedback; onRetry: () => void; onShow: () => void; onContinue?: () => void }) {
  const { check, played, ply, shown } = feedback;
  const expected = moveText(ply, check.expected.san);
  const replaced = replacedText(check.expected);
  if (check.kind === 'repertoire') {
    return (
      <div className="practice-feedback feedback-good">
        <p className="feedback-title">
          <span aria-hidden="true">✓ </span>Repertoire move: {expected}
        </p>
        <WhyDetails why={check.why} />
      </div>
    );
  }
  if (check.kind === 'playable') {
    return (
      <div className="practice-feedback feedback-playable">
        <p className="feedback-title">Good move, but not your repertoire move.</p>
        <p>
          You played {moveText(ply, played.san)}. Your repertoire plays <strong>{expected}</strong> (arrow on the board){' '}
          <OriginTag origin={check.expected.origin} />
        </p>
        {replaced && <p className="replaced-note">{replaced}</p>}
        {check.why && <p className="why-text">{check.why}</p>}
        {check.verdict && <VerdictLine verdict={check.verdict} ply={ply} />}
        {onContinue && (
          <button type="button" className="primary" onClick={onContinue}>
            Continue
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="practice-feedback feedback-mistake">
      <p className="feedback-title">
        <span aria-hidden="true">✗ </span>
        {moveText(ply, played.san)} is a mistake here.
      </p>
      {check.verdict && <VerdictLine verdict={check.verdict} ply={ply} />}
      {shown ? (
        <>
          <p>
            Your repertoire plays <strong>{expected}</strong> <OriginTag origin={check.expected.origin} />
          </p>
          {replaced && <p className="replaced-note">{replaced}</p>}
          {check.why && <p className="why-text">{check.why}</p>}
          {onContinue && (
            <button type="button" className="primary" onClick={onContinue}>
              Continue
            </button>
          )}
        </>
      ) : (
        <>
          <WhyDetails why={check.why} summary="Hint: the idea of the repertoire move" />
          <div className="button-row">
            <button type="button" className="primary" onClick={onRetry}>
              Try again
            </button>
            <button type="button" onClick={onShow}>
              Show move
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function PracticeTab({ rep, edges }: { rep: Repertoire; edges: RepertoireEdge[] }) {
  const { practice } = useServices();
  const [sans, setSans] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>('starting');
  const [pending, setPending] = useState<PlayedMove | undefined>();
  const [feedback, setFeedback] = useState<Feedback | undefined>();
  const [tally, setTally] = useState<Tally>(NO_TALLY);
  const [coverage, setCoverage] = useState<{ practiced: number; total: number } | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [typed, setTyped] = useState('');
  const [picked, setPicked] = useState<string | undefined>();

  // Async steps check `run` so a restarted or unmounted line ignores late answers.
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);
  const tallyRef = useRef<Tally>(NO_TALLY);
  const attempted = useRef(new Set<number>());
  const edgesRef = useRef(edges);
  edgesRef.current = edges;

  const fen = useMemo(() => fenOf(sans), [sans]);
  const userTurn = sideToMove(fen) === rep.color;

  const refreshCoverage = useCallback(() => {
    practice.coverage(rep.id).then(setCoverage, (err: unknown) => {
      log.warn('ui.practice_coverage_failed', 'Could not load practice coverage', { repertoireId: rep.id }, err);
    });
  }, [practice, rep.id]);

  const complete = useCallback(
    (line: string[]) => {
      setPhase(line.length === 0 ? 'empty' : 'complete');
      if (line.length === 0) return;
      const t = tallyRef.current;
      log.info('ui.practice_line_complete', 'Practice line complete', { repertoireId: rep.id, plies: line.length, ...t });
      refreshCoverage();
    },
    [rep.id, refreshCoverage],
  );

  const opponentTurn = useCallback(
    (token: number, line: string[], delay: number) => {
      setPhase('opponent');
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        try {
          const reply = await practice.nextOpponentMove(rep.id, fenOf(line));
          if (token !== run.current) return;
          if (!reply) return complete(line);
          const next = [...line, reply.san];
          setSans(next);
          refreshCoverage();
          if (hasUserMove(edgesRef.current, fenOf(next))) setPhase('user');
          else complete(next);
        } catch (err) {
          if (token !== run.current) return;
          log.error('ui.practice_failed', 'The practice opponent could not move', { repertoireId: rep.id }, err);
          setError(errorText(err));
          setPhase('error');
        }
      }, delay);
    },
    [practice, rep.id, complete, refreshCoverage],
  );

  const start = useCallback(() => {
    run.current += 1;
    const token = run.current;
    clearTimeout(timer.current);
    abort.current?.abort();
    tallyRef.current = NO_TALLY;
    attempted.current = new Set();
    setTally(NO_TALLY);
    setSans([]);
    setPending(undefined);
    setFeedback(undefined);
    setError(undefined);
    setPicked(undefined);
    if (sideToMove(START_FEN) === rep.color) {
      setPhase(hasUserMove(edgesRef.current, START_FEN) ? 'user' : 'empty');
    } else {
      // The app opens for White at once; a timer (not a direct call) so a
      // StrictMode remount cancels it instead of playing twice.
      opponentTurn(token, [], 0);
    }
  }, [rep.color, opponentTurn]);

  useEffect(() => {
    start();
    refreshCoverage();
    return () => {
      run.current += 1;
      clearTimeout(timer.current);
      abort.current?.abort();
    };
  }, [start, refreshCoverage]);

  const count = (ply: number, kind: PracticeCheck['kind']) => {
    if (attempted.current.has(ply)) return;
    attempted.current.add(ply);
    const t = tallyRef.current;
    const next =
      kind === 'repertoire' ? { ...t, right: t.right + 1 } : kind === 'playable' ? { ...t, playable: t.playable + 1 } : { ...t, mistakes: t.mistakes + 1 };
    tallyRef.current = next;
    setTally(next);
  };

  const submit = async (played: PlayedMove) => {
    if (phase !== 'user') return;
    const token = run.current;
    const ply = sans.length + 1;
    const ctl = new AbortController();
    abort.current = ctl;
    setPicked(undefined);
    setError(undefined);
    setFeedback(undefined);
    setPending(played);
    setPhase('thinking');
    try {
      const check = await practice.checkUserMove(rep.id, fen, played.san, { signal: ctl.signal });
      if (token !== run.current) return;
      if (!check) {
        setPending(undefined);
        return complete(sans);
      }
      log.info('ui.practice_move', `Practice move: ${check.kind}`, { repertoireId: rep.id, ply, kind: check.kind });
      count(ply, check.kind);
      setFeedback({ check, played, ply });
      if (check.kind === 'mistake') {
        setPhase('review');
        return;
      }
      // Repertoire and playable moves both continue with the repertoire move on the board.
      const next = [...sans, check.expected.san];
      setPending(undefined);
      setSans(next);
      if (check.kind === 'repertoire') opponentTurn(token, next, OPPONENT_REPLY_MS);
      else setPhase('review');
    } catch (err) {
      if (token !== run.current || isAbort(err, ctl.signal)) return;
      log.error('ui.practice_check_failed', 'Could not check the practice move', { repertoireId: rep.id, ply }, err);
      setPending(undefined);
      setError(`Could not check your move: ${errorText(err)}`);
      setPhase('user');
    }
  };

  const retry = () => {
    setPending(undefined);
    setFeedback(undefined);
    setPhase('user');
  };

  const showMove = () => {
    if (!feedback) return;
    setPending(undefined);
    setSans((s) => [...s, feedback.check.expected.san]);
    setFeedback({ ...feedback, shown: true });
  };

  const proceed = () => opponentTurn(run.current, sans, OPPONENT_REPLY_MS);

  const onTyped = (event: FormEvent) => {
    event.preventDefault();
    if (!typed.trim()) return;
    const played = playTyped(fen, typed);
    if (!played) {
      setError(`“${typed.trim()}” is not a legal move here.`);
      return;
    }
    setTyped('');
    void submit(played);
  };

  const canMove = phase === 'user' && userTurn;
  const ownPiece = (pieceType: string | undefined) => Boolean(pieceType && pieceType[0] === (rep.color === 'white' ? 'w' : 'b'));
  const onSquareClick = (square: string, pieceType: string | undefined) => {
    if (!canMove) return;
    if (picked && picked !== square && !ownPiece(pieceType)) {
      const played = playSquares(fen, picked, square);
      setPicked(undefined);
      if (played) void submit(played);
      return;
    }
    setPicked(ownPiece(pieceType) && picked !== square ? square : undefined);
  };

  const positions = useMemo(() => buildPositions(sans), [sans]);
  const last = positions.at(-1);
  const boardFen = pending?.fen ?? fen;
  const squareStyles: Record<string, CSSProperties> = {};
  if (pending) {
    const bg = feedback?.check.kind === 'mistake' ? 'var(--wrong-bg)' : 'var(--last-move)';
    squareStyles[pending.from] = { background: bg };
    squareStyles[pending.to] = { background: bg };
  } else if (last?.from && last.to) {
    squareStyles[last.from] = { background: 'var(--last-move)' };
    squareStyles[last.to] = { background: 'var(--last-move)' };
  }
  if (picked) {
    squareStyles[picked] = { background: 'var(--last-move)' };
    for (const t of targetsFrom(fen, picked)) squareStyles[t] = { boxShadow: 'inset 0 0 0 3px var(--last-move)' };
  }
  const showArrow = feedback && (feedback.check.kind === 'playable' || feedback.shown);
  const expectedUci = feedback?.check.expected.uci;
  const arrows =
    showArrow && expectedUci ? [{ startSquare: expectedUci.slice(0, 2), endSquare: expectedUci.slice(2, 4), color: EXPECTED_ARROW_COLOR }] : [];

  const lastSan = sans.at(-1);
  const prompt =
    phase === 'opponent'
      ? 'The opponent is moving…'
      : phase === 'user'
        ? lastSan
          ? `After ${formatLine([lastSan], sans.length)}, play your move as ${COLOR_NAMES[rep.color]}.`
          : `Play your first move as ${COLOR_NAMES[rep.color]}.`
        : undefined;
  const continueAction = phase === 'review' && (feedback?.check.kind === 'playable' || feedback?.shown) ? proceed : undefined;

  return (
    <div className="practice">
      <section className="panel practice-panel" aria-labelledby="practice-heading">
        <header className="drill-header">
          <h2 id="practice-heading">Play the line</h2>
          <span className="muted">The app plays the opponent’s replies from your repertoire, rotating through branches.</span>
        </header>
        <CoverageBar coverage={coverage} />
        <p className="line-moves" aria-label="Line so far">
          {sans.length ? formatLine(sans) : 'Starting position'}
        </p>
        <div className="drill-body">
          <div className="board solo-board" role="group" aria-label="Practice board" data-orientation={rep.color}>
            <Chessboard
              options={{
                id: 'practice-board',
                position: boardFen,
                boardOrientation: rep.color,
                allowDragging: canMove,
                allowDrawingArrows: false,
                animationDurationInMs: 150,
                squareStyles,
                arrows,
                canDragPiece: ({ piece }) => canMove && ownPiece(piece.pieceType),
                onPieceDrop: ({ sourceSquare, targetSquare }) => {
                  if (!canMove || !targetSquare) return false;
                  const played = playSquares(fen, sourceSquare, targetSquare);
                  if (!played) return false;
                  void submit(played);
                  return true;
                },
                onSquareClick: ({ square, piece }) => onSquareClick(square, piece?.pieceType),
              }}
            />
          </div>
          <div className="drill-side">
            {prompt && <p className="drill-prompt">{prompt}</p>}
            <div aria-live="polite" className="practice-live">
              {phase === 'thinking' && (
                <p role="status" className="thinking">
                  Checking your move with the engine…
                </p>
              )}
              {feedback && <FeedbackView feedback={feedback} onRetry={retry} onShow={showMove} onContinue={continueAction} />}
            </div>
            {phase === 'complete' && (
              <div className="line-complete" role="status">
                <h3>Line complete</h3>
                <p>
                  {tally.right} right · {tally.playable} playable · {tally.mistakes} {tally.mistakes === 1 ? 'mistake' : 'mistakes'}
                </p>
                <button type="button" className="primary" onClick={start}>
                  Practice another branch
                </button>
              </div>
            )}
            {phase === 'empty' && <p className="muted">This repertoire has no line to practice yet. Add moves in the Edit tab.</p>}
            {canMove && (
              <form className="typed-move" onSubmit={onTyped}>
                <label htmlFor="practice-typed">Or type your move (SAN)</label>
                <div className="button-row">
                  <input
                    id="practice-typed"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="e.g. Nf3"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                  <button type="submit" disabled={!typed.trim()}>
                    Play
                  </button>
                </div>
              </form>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {phase !== 'starting' && phase !== 'complete' && (sans.length > 0 || phase === 'error') && (
              <button type="button" onClick={() => start()}>
                Restart line
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
