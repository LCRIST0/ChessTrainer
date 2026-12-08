import type { RepertoireEdge, TrainingCard } from '@/core/types';
import {
  buildEdge,
  cardId,
  deriveCards,
  describeLine,
  edgeId,
  edgesFromSanLine,
  edgesOnlyReachableThrough,
  epdFromFen,
  INITIAL_FEN,
  normalizeSan,
  plyOfMoveFrom,
  repertoireIdOf,
  startEpd,
  walkTree,
} from '../tree';
import { epdAfter, fenAfter } from './fakes';

const REP = 'rep-1';
const NOW = Date.UTC(2026, 11, 8, 12);

/** White repertoire where 1.e4 e5 2.Nf3 Nc6 and 1.e4 Nc6 2.Nf3 e5 reach the same position X. */
function transposingTree(): RepertoireEdge[] {
  const lines = [
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'],
    ['e4', 'Nc6', 'Nf3', 'e5'],
  ];
  const byId = new Map<string, RepertoireEdge>();
  for (const line of lines) for (const e of edgesFromSanLine(REP, 'white', line, 'manual')) byId.set(e.id, e);
  return [...byId.values()];
}

function edgeAt(edges: RepertoireEdge[], line: string[], san: string): RepertoireEdge {
  const epd = epdAfter(line);
  const e = edges.find((x) => x.fromEpd === epd && x.san === san);
  if (!e) throw new Error(`no edge ${san} after ${line.join(' ')}`);
  return e;
}

describe('ids and FEN helpers', () => {
  it('takes the first four FEN fields as EPD', () => {
    expect(epdFromFen(INITIAL_FEN)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  });

  it('builds ids that start with the repertoire id', () => {
    const epd = epdFromFen(INITIAL_FEN);
    expect(edgeId(REP, epd, 'e2e4')).toBe(`${REP}:${epd}:e2e4`);
    expect(cardId(REP, epd)).toBe(`${REP}:${epd}`);
    expect(repertoireIdOf(edgeId(REP, epd, 'e2e4'))).toBe(REP);
  });

  it('computes the ply of the next move from the FEN counters', () => {
    expect(plyOfMoveFrom(INITIAL_FEN)).toBe(1);
    expect(plyOfMoveFrom(fenAfter(['e4']))).toBe(2);
    expect(plyOfMoveFrom(fenAfter(['e4', 'e5', 'Nf3']))).toBe(4);
  });

  it('describes the last move of a line', () => {
    expect(describeLine([])).toBe('the starting position');
    expect(describeLine(['e4', 'e5', 'Nf3'])).toBe('2. Nf3');
    expect(describeLine(['e4', 'e5', 'Nf3', 'Nc6'])).toBe('2... Nc6');
  });

  it('normalizes SAN marks and castling zeros', () => {
    expect(normalizeSan('Qxf7#')).toBe('Qxf7');
    expect(normalizeSan('Nf3+!?')).toBe('Nf3');
    expect(normalizeSan('0-0-0')).toBe('O-O-O');
  });
});

describe('buildEdge', () => {
  it('replays SAN with chess.js and marks the side from the repertoire color', () => {
    const user = buildEdge({ repertoireId: REP, color: 'white', fromFen: INITIAL_FEN, move: 'e4', origin: 'manual' });
    expect(user).toMatchObject({ san: 'e4', uci: 'e2e4', ply: 1, side: 'user', toEpd: epdAfter(['e4']) });
    const opp = buildEdge({ repertoireId: REP, color: 'white', fromFen: fenAfter(['e4']), move: 'c7c5', origin: 'explorer', share: 0.3 });
    expect(opp).toMatchObject({ san: 'c5', uci: 'c7c5', ply: 2, side: 'opponent', share: 0.3 });
  });

  it('rejects illegal moves with a readable error', () => {
    expect(() => buildEdge({ repertoireId: REP, color: 'white', fromFen: INITIAL_FEN, move: 'e5', origin: 'manual' })).toThrow(
      /not a legal move/,
    );
    expect(() => edgesFromSanLine(REP, 'white', ['e4', 'e4'], 'catalog')).toThrow(/Move 2 \(e4\)/);
  });

  it('finds the start position of a repertoire', () => {
    expect(startEpd({ startSan: [] })).toBe(epdFromFen(INITIAL_FEN));
    expect(startEpd({ startSan: ['d4', 'd5', 'c4'] })).toBe(epdAfter(['d4', 'd5', 'c4']));
  });
});

describe('walkTree', () => {
  it('reaches transposed positions once, with a shortest path', () => {
    const nodes = walkTree(transposingTree());
    const x = nodes.get(epdAfter(['e4', 'e5', 'Nf3', 'Nc6']));
    expect(x).toBeDefined();
    expect(epdAfter(['e4', 'Nc6', 'Nf3', 'e5'])).toBe(x!.epd);
    expect(x!.lineSan).toHaveLength(4);
    expect(nodes.get(epdAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3']))?.lineSan).toEqual([
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3',
    ]);
  });
});

describe('edgesOnlyReachableThrough', () => {
  it('keeps a transposed position and its subtree when one path is removed', () => {
    const edges = transposingTree();
    const nc6 = edgeAt(edges, ['e4'], 'Nc6');
    const removed = new Set(edgesOnlyReachableThrough(edges, nc6.id));
    expect([...removed].map((id) => edges.find((e) => e.id === id)!.san).sort()).toEqual(['Nc6', 'Nf3', 'e5'].sort());
    // X (after 2...Nc6 / 2...e5) is still reachable via 1...e5, so Bc4, Bc5, c3 stay.
    expect(removed.has(edgeAt(edges, ['e4', 'e5', 'Nf3', 'Nc6'], 'Bc4').id)).toBe(false);
    expect(removed.has(edgeAt(edges, ['e4', 'e5'], 'Nf3').id)).toBe(false);
  });

  it('removes the shared subtree once no path reaches it', () => {
    const edges = transposingTree();
    const first = new Set(edgesOnlyReachableThrough(edges, edgeAt(edges, ['e4'], 'Nc6').id));
    const rest = edges.filter((e) => !first.has(e.id));
    const second = edgesOnlyReachableThrough(rest, edgeAt(rest, ['e4'], 'e5').id);
    expect(second.map((id) => rest.find((e) => e.id === id)!.san).sort()).toEqual(['Bc4', 'Bc5', 'Nc6', 'Nf3', 'c3', 'e5'].sort());
  });

  it('removing the root move empties the tree', () => {
    const edges = transposingTree();
    expect(edgesOnlyReachableThrough(edges, edgeAt(edges, [], 'e4').id)).toHaveLength(edges.length);
  });
});

describe('deriveCards', () => {
  it('creates one card per user position with a path and the expected move', () => {
    const edges = transposingTree();
    const { put, remove } = deriveCards({ id: REP }, edges, [], NOW);
    expect(remove).toEqual([]);
    // Initial (e4), after 1...e5 (Nf3), after 1...Nc6 (Nf3), X (Bc4), after 3...Bc5 (c3).
    expect(put).toHaveLength(5);
    const x = put.find((c) => c.fromEpd === epdAfter(['e4', 'e5', 'Nf3', 'Nc6']))!;
    expect(x.id).toBe(cardId(REP, x.fromEpd));
    expect(x).toMatchObject({ expectedSan: 'Bc4', expectedUci: 'f1c4', repertoireId: REP });
    expect(x.lineSan).toHaveLength(4);
    expect(x.fsrs).toMatchObject({ state: 0, reps: 0, due: NOW });
    const root = put.find((c) => c.fromEpd === epdFromFen(INITIAL_FEN))!;
    expect(root.lineSan).toEqual([]);
    expect(root.expectedSan).toBe('e4');
  });

  it('keeps FSRS state of unchanged cards, resets changed moves and removes orphans', () => {
    const edges = transposingTree();
    const first = deriveCards({ id: REP }, edges, [], NOW).put;
    const studied: TrainingCard[] = first.map((c) => ({ ...c, fsrs: { ...c.fsrs, state: 2, reps: 3, due: NOW + 5 } }));

    // Swap 3.Bc4 for 3.Bb5 (its subtree goes) and drop the 1...Nc6 branch.
    const x = epdAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    const bc4 = edgeAt(edges, ['e4', 'e5', 'Nf3', 'Nc6'], 'Bc4');
    const gone = new Set([
      ...edgesOnlyReachableThrough(edges, bc4.id),
      ...edgesOnlyReachableThrough(edges, edgeAt(edges, ['e4'], 'Nc6').id),
    ]);
    const next = edges.filter((e) => !gone.has(e.id));
    next.push(buildEdge({ repertoireId: REP, color: 'white', fromFen: fenAfter(['e4', 'e5', 'Nf3', 'Nc6']), move: 'Bb5', origin: 'manual' }));

    const { put, remove } = deriveCards({ id: REP }, next, studied, NOW + 100);
    expect(put).toHaveLength(1);
    expect(put[0]).toMatchObject({ fromEpd: x, expectedSan: 'Bb5', fsrs: { state: 0, reps: 0, due: NOW + 100 } });
    expect(remove.sort()).toEqual(
      [cardId(REP, epdAfter(['e4', 'Nc6'])), cardId(REP, epdAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']))].sort(),
    );
  });
});
