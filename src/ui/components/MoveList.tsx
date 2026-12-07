import { memo } from 'react';
import type { Color, MoveEval } from '@/core/types';
import { LABEL_MARKERS, LABEL_NAMES, moveNumber } from '../lib/format';

interface MoveListProps {
  sanMoves: readonly string[];
  /** Per-ply evals when available; index i is ply i + 1. */
  evals?: readonly MoveEval[];
  playerColor: Color;
  currentPly: number;
  onSelect: (ply: number) => void;
}

const FLAGGED = new Set(['inaccuracy', 'mistake', 'blunder']);

export const MoveList = memo(function MoveList({ sanMoves, evals, playerColor, currentPly, onSelect }: MoveListProps) {
  const rows: { number: number; white?: number; black?: number }[] = [];
  for (let ply = 1; ply <= sanMoves.length; ply += 2) {
    rows.push({ number: moveNumber(ply), white: ply, black: ply + 1 <= sanMoves.length ? ply + 1 : undefined });
  }

  const cell = (ply: number | undefined) => {
    if (ply === undefined) return <td />;
    const san = sanMoves[ply - 1] ?? '';
    const color: Color = ply % 2 === 1 ? 'white' : 'black';
    const ev = evals?.[ply - 1];
    // Only the player's own moves carry labels: the review is about them.
    const label = color === playerColor && ev && ev.ply === ply ? ev.label : undefined;
    const flagged = label !== undefined && FLAGGED.has(label);
    const marker = flagged ? LABEL_MARKERS[label] : '';
    const classes = ['move', color === playerColor ? 'mine' : 'theirs'];
    if (flagged) classes.push(`label-${label}`);
    if (ply === currentPly) classes.push('current');
    const description = `${moveNumber(ply)}${color === 'white' ? '.' : '…'} ${san}${flagged ? `, ${LABEL_NAMES[label].toLowerCase()}` : ''}`;
    return (
      <td>
        <button
          type="button"
          className={classes.join(' ')}
          aria-current={ply === currentPly ? 'step' : undefined}
          aria-label={description}
          data-ply={ply}
          onClick={() => onSelect(ply)}
        >
          {san}
          {marker && <span className="marker">{marker}</span>}
        </button>
      </td>
    );
  };

  return (
    <table className="move-list">
      <caption className="visually-hidden">Moves</caption>
      <thead className="visually-hidden">
        <tr>
          <th scope="col">Move</th>
          <th scope="col">White</th>
          <th scope="col">Black</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.number}>
            <th scope="row" className="move-number">
              {row.number}.
            </th>
            {cell(row.white)}
            {cell(row.black)}
          </tr>
        ))}
      </tbody>
    </table>
  );
});
