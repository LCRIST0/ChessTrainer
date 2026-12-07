import type { Color, PositionEval } from '@/core/types';
import { describeEval, formatEval, whiteShare } from '../lib/format';

interface EvalBarProps {
  evaluation?: PositionEval;
  /** Side shown at the bottom, matching the board orientation. */
  orientation: Color;
}

export function EvalBar({ evaluation, orientation }: EvalBarProps) {
  const share = evaluation ? whiteShare(evaluation) : 0.5;
  // One decimal fits the narrow bar; the accessible label keeps two.
  const text = evaluation ? formatEval(evaluation, 1) : '–';
  const label = evaluation ? `Evaluation: ${describeEval(evaluation)}` : 'No evaluation available';
  const whiteOnTop = orientation === 'black';
  const whiteAhead = share >= 0.5;
  return (
    <div
      className={`eval-bar${evaluation ? '' : ' eval-bar-empty'}`}
      role="img"
      aria-label={label}
      data-testid="eval-bar"
    >
      <div
        className="eval-bar-white"
        style={{ height: `${share * 100}%`, [whiteOnTop ? 'top' : 'bottom']: 0 }}
      />
      <span
        className={`eval-bar-text ${whiteAhead ? 'on-white' : 'on-black'}`}
        style={{ [whiteAhead !== whiteOnTop ? 'bottom' : 'top']: '4px' }}
        aria-hidden="true"
      >
        {text}
      </span>
    </div>
  );
}
