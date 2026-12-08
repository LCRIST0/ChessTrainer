import { useMemo } from 'react';
import type { RepertoireTree, TreeLine, TreeMove } from '../lib/openings';
import { layoutTree, percent } from '../lib/openings';
import { moveNumberLabel } from '../lib/format';

interface MoveTreeProps {
  tree: RepertoireTree;
  /** Edge id of the selected move; null selects the start position. */
  selectedId: string | null;
  onSelect: (edgeId: string | null) => void;
}

function describe(m: TreeMove): string {
  const e = m.edge;
  const who = e.side === 'user' ? 'your move' : `opponent${e.share !== undefined ? `, ${percent(e.share)} of games` : ''}`;
  return `${moveNumberLabel(e.ply)} ${e.san}, ${who}${e.note ? ', has a note' : ''}`;
}

function Move({ move, first, selected, onSelect }: { move: TreeMove; first: boolean; selected: boolean; onSelect: () => void }) {
  const e = move.edge;
  // Black's moves carry a number only where a line starts, like a printed game score.
  const number = e.ply % 2 === 1 || first ? moveNumberLabel(e.ply) : '';
  return (
    <button
      type="button"
      className={`tree-move tree-${e.side}`}
      aria-label={describe(move)}
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
    >
      {number && <span className="move-number">{number}</span>}
      {e.san}
      {e.side === 'opponent' && e.share !== undefined && <span className="tree-share">{percent(e.share)}</span>}
      {e.note && (
        <span className="tree-note" aria-hidden="true">
          ✎
        </span>
      )}
    </button>
  );
}

function Line({ line, selectedId, onSelect }: { line: TreeLine; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <>
      {line.moves.map((m, i) => (
        <Move key={m.edge.id} move={m} first={i === 0} selected={m.edge.id === selectedId} onSelect={() => onSelect(m.edge.id)} />
      ))}
      {line.transposes && <span className="muted tree-transposes">(transposes)</span>}
      {line.branches.length > 0 && (
        <ul className="tree-branches">
          {line.branches.map((b) => (
            <li key={b.moves[0]?.edge.id}>
              <Line line={b} selectedId={selectedId} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function MoveTree({ tree, selectedId, onSelect }: MoveTreeProps) {
  const root = useMemo(() => layoutTree(tree), [tree]);
  return (
    <div className="move-tree" aria-label="Move tree">
      <button type="button" className="tree-move tree-root" aria-current={selectedId === null ? 'true' : undefined} onClick={() => onSelect(null)}>
        Start
      </button>
      <Line line={root} selectedId={selectedId} onSelect={onSelect} />
    </div>
  );
}
