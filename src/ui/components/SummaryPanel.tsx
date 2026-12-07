import type { Game, GameSummary } from '@/core/types';
import { LABEL_MARKERS, LABEL_NAMES, LABEL_ORDER, PHASE_NAMES, moveNumberLabel } from '../lib/format';

interface SummaryPanelProps {
  game: Game;
  summary: GameSummary;
  onJump: (ply: number) => void;
  /** False when per-move evals were dropped, so jumping shows no eval. */
  hasMoves: boolean;
}

export function SummaryPanel({ game, summary, onJump, hasMoves }: SummaryPanelProps) {
  const firstPly = summary.firstMistakePly;
  return (
    <section className="panel summary" aria-labelledby="summary-heading">
      <h2 id="summary-heading">Summary</h2>
      <dl className="summary-list">
        <div>
          <dt>Accuracy</dt>
          <dd className="accuracy">{summary.accuracy.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Opening</dt>
          <dd>
            {game.openingName ? `${game.eco ? `${game.eco} ` : ''}${game.openingName}` : 'Unknown'}
          </dd>
        </div>
        <div>
          <dt>First mistake</dt>
          <dd>
            {firstPly !== undefined ? (
              <button type="button" className="link-button" onClick={() => onJump(firstPly)}>
                Move {moveNumberLabel(firstPly)} {game.sanMoves[firstPly - 1] ?? ''}
                {summary.firstMistakePhase ? ` (${PHASE_NAMES[summary.firstMistakePhase].toLowerCase()})` : ''}
              </button>
            ) : (
              'None'
            )}
          </dd>
        </div>
        <div>
          <dt>Decisive phase</dt>
          <dd>{summary.decisivePhase ? PHASE_NAMES[summary.decisivePhase] : '—'}</dd>
        </div>
      </dl>
      <h3 className="counts-heading">Your moves</h3>
      <ul className="label-counts">
        {LABEL_ORDER.map((label) => (
          <li key={label} className={`label-${label}`}>
            <span className="count-name">
              {LABEL_NAMES[label]}
              {LABEL_MARKERS[label] && <span className="marker"> {LABEL_MARKERS[label]}</span>}
            </span>
            <span className="count-value">{summary.counts[label]}</span>
          </li>
        ))}
      </ul>
      {!hasMoves && (
        <p className="note">
          Move-by-move evaluations were dropped when this game left the analyzed window. The summary is kept.
        </p>
      )}
    </section>
  );
}
