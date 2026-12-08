import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import type { Game, GameAnalysis, MoveEval, PositionEval } from '@/core/types';
import { useServices } from '../services';
import { useQueueProgress } from '../hooks/useQueueProgress';
import { buildPositions } from '../lib/chess';
import { EvalBar } from '../components/EvalBar';
import { MoveList } from '../components/MoveList';
import { SummaryPanel } from '../components/SummaryPanel';
import {
  COLOR_NAMES,
  LABEL_NAMES,
  RESULT_NAMES,
  SITE_NAMES,
  TIME_CLASS_NAMES,
  formatDate,
  moveNumberLabel,
} from '../lib/format';

// SVG arrow colors cannot read CSS variables reliably, so this one is fixed.
const BEST_ARROW_COLOR = 'rgba(21, 128, 61, 0.8)';

type LoadState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; game: Game; analysis?: GameAnalysis };

/** Eval of the position shown at `ply` (0 = start), White's view. */
export function evalAtPly(moves: readonly MoveEval[] | undefined, ply: number): PositionEval | undefined {
  if (!moves || moves.length === 0) return undefined;
  if (ply === 0) return moves[0]?.before;
  return moves[ply - 1]?.after;
}

function sanFromUci(fen: string, uci: string | undefined): string | undefined {
  if (!uci || uci.length < 4) return undefined;
  try {
    const chess = new Chess(fen);
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return move.san;
  } catch {
    return undefined;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function ReviewScreen() {
  const { id = '' } = useParams();
  const { repo, queue } = useServices();
  const progress = useQueueProgress();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [ply, setPly] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    setPly(0);
    void Promise.all([repo.getGame(id), repo.getAnalysis(id)]).then(([game, analysis]) => {
      if (cancelled) return;
      setState(game ? { status: 'ready', game, analysis } : { status: 'missing' });
    });
    return () => {
      cancelled = true;
    };
  }, [repo, id]);

  useEffect(
    () =>
      queue.onGameAnalyzed((analysis) => {
        if (analysis.gameId !== id) return;
        setState((prev) => (prev.status === 'ready' ? { ...prev, analysis } : prev));
      }),
    [queue, id],
  );

  const game = state.status === 'ready' ? state.game : undefined;
  const analysis = state.status === 'ready' ? state.analysis : undefined;
  const positions = useMemo(() => buildPositions(game?.sanMoves ?? []), [game]);
  const lastPly = positions.length - 1;

  const go = useCallback((target: number) => setPly(Math.max(0, Math.min(lastPly, target))), [lastPly]);

  // Layout effect: the listener (and its lastPly) is in place as soon as the
  // board is on screen. A passive effect can lag the paint, so an early key
  // press would hit the previous listener, which still has lastPly 0.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      const actions: Record<string, () => void> = {
        ArrowLeft: () => setPly((p) => Math.max(0, p - 1)),
        ArrowRight: () => setPly((p) => Math.min(lastPly, p + 1)),
        Home: () => setPly(0),
        End: () => setPly(lastPly),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastPly]);

  if (state.status === 'loading') return <p className="muted">Loading game…</p>;
  if (state.status === 'missing' || !game) {
    return (
      <section className="panel empty">
        <h1>Game not found</h1>
        <p>
          <Link to="/games">Back to your games</Link>
        </p>
      </section>
    );
  }

  const moves = analysis?.moves;
  const position = positions[ply] ?? positions[0]!;
  const evaluation = evalAtPly(moves, ply);
  const currentMove = ply > 0 ? moves?.[ply - 1] : undefined;
  const flagged =
    currentMove && currentMove.color === game.playerColor && ['inaccuracy', 'mistake', 'blunder'].includes(currentMove.label)
      ? currentMove
      : undefined;
  const bestSan = flagged ? sanFromUci(flagged.before.fen, flagged.before.bestMoveUci) : undefined;
  const bestUci = flagged?.before.bestMoveUci;

  const squareStyles: Record<string, CSSProperties> = {};
  if (position.from && position.to) {
    squareStyles[position.from] = { background: 'var(--last-move)' };
    squareStyles[position.to] = { background: 'var(--last-move)' };
  }

  const analyzingThis = progress.currentGameId === game.id;
  const player = `You${game.playerRating ? ` (${game.playerRating})` : ''}`;
  const opponent = `${game.opponentName}${game.opponentRating ? ` (${game.opponentRating})` : ''}`;

  return (
    <div className="review">
      <header className="review-header">
        <h1>
          {player} vs {opponent}
        </h1>
        <p className="muted">
          <span className={`result result-${game.result}`}>{RESULT_NAMES[game.result]}</span> as{' '}
          {COLOR_NAMES[game.playerColor]} · {TIME_CLASS_NAMES[game.timeClass]} {game.timeControl} ·{' '}
          {formatDate(game.playedAt)} ·{' '}
          <a href={game.url} target="_blank" rel="noreferrer">
            View on {SITE_NAMES[game.site]}
          </a>
        </p>
      </header>

      <div className="review-board-area">
        <div className="board-with-eval">
          <EvalBar evaluation={evaluation} orientation={game.playerColor} />
          <div className="board" aria-label={`Board after ${ply === 0 ? 'the start' : `move ${moveNumberLabel(ply)} ${game.sanMoves[ply - 1]}`}`} role="group">
            <Chessboard
              options={{
                id: 'review-board',
                position: position.fen,
                boardOrientation: game.playerColor,
                allowDragging: false,
                allowDrawingArrows: false,
                animationDurationInMs: 150,
                squareStyles,
                arrows:
                  bestUci && bestUci.length >= 4
                    ? [{ startSquare: bestUci.slice(0, 2), endSquare: bestUci.slice(2, 4), color: BEST_ARROW_COLOR }]
                    : [],
              }}
            />
          </div>
        </div>
        <div className="nav-buttons" role="group" aria-label="Move navigation">
          <button type="button" onClick={() => go(0)} disabled={ply === 0} aria-label="First position">
            ⏮
          </button>
          <button type="button" onClick={() => go(ply - 1)} disabled={ply === 0} aria-label="Previous move">
            ◀
          </button>
          <span className="ply-indicator" aria-live="polite" data-testid="ply-indicator">
            {ply === 0 ? 'Start' : `${moveNumberLabel(ply)} ${game.sanMoves[ply - 1]}`}
          </span>
          <button type="button" onClick={() => go(ply + 1)} disabled={ply === lastPly} aria-label="Next move">
            ▶
          </button>
          <button type="button" onClick={() => go(lastPly)} disabled={ply === lastPly} aria-label="Last position">
            ⏭
          </button>
        </div>
        {flagged && (
          <p className={`move-feedback label-${flagged.label}`}>
            {moveNumberLabel(flagged.ply)} {flagged.san} was {/^[aeiou]/i.test(flagged.label) ? 'an' : 'a'}{' '}
            {LABEL_NAMES[flagged.label].toLowerCase()}.{bestSan && ` Engine preferred ${bestSan}.`}
          </p>
        )}
      </div>

      <div className="review-side">
        <section className="panel moves-panel" aria-label="Moves">
          <MoveList
            sanMoves={game.sanMoves}
            evals={moves}
            playerColor={game.playerColor}
            currentPly={ply}
            onSelect={go}
          />
        </section>
        {analysis ? (
          <SummaryPanel game={game} summary={analysis.summary} onJump={go} hasMoves={Boolean(moves?.length)} />
        ) : (
          <section className="panel waiting" role="status">
            <h2>Waiting for analysis</h2>
            <p className="muted">
              {analyzingThis && progress.currentPly !== undefined && progress.currentTotalPlies
                ? `Analyzing now — ply ${progress.currentPly} of ${progress.currentTotalPlies}.`
                : 'This game is not analyzed yet. Results appear here as soon as it is done.'}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
