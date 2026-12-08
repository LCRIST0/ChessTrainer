// Practice mode: the user plays a whole line from move 1 while the app answers
// with the repertoire's opponent moves, rotating through branches over runs.

import type { GuideLibrary, MoveJudge, PracticeCheck, PracticeService, RepertoireStore } from '@/core/contracts';
import type { RepertoireEdge } from '@/core/types';
import { getLogger } from '@/log';
import { isPlayable, explainMove } from './training';
import { cardId, epdFromFen, playMove } from './tree';

const log = getLogger('app');

export interface PracticeServiceDeps {
  store: RepertoireStore;
  judge: MoveJudge;
  guides?: GuideLibrary;
  now?: () => number;
}

/**
 * Least practiced first so every branch comes up; among equals the more common
 * reply, then SAN so the order is stable.
 */
export function compareOpponentMoves(a: RepertoireEdge, b: RepertoireEdge): number {
  return (a.practiced ?? 0) - (b.practiced ?? 0) || (b.share ?? 0) - (a.share ?? 0) || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0);
}

export function pickOpponentMove(edges: RepertoireEdge[]): RepertoireEdge | undefined {
  return [...edges].sort(compareOpponentMoves)[0];
}

export function createPracticeService(deps: PracticeServiceDeps): PracticeService {
  const { store, judge, guides } = deps;
  const clock = deps.now ?? Date.now;

  async function movesAt(repertoireId: string, fromFen: string, side: RepertoireEdge['side']): Promise<RepertoireEdge[]> {
    const epd = epdFromFen(fromFen);
    return (await store.listEdges(repertoireId)).filter((e) => e.fromEpd === epd && e.side === side);
  }

  async function nextOpponentMove(repertoireId: string, fromFen: string): Promise<RepertoireEdge | undefined> {
    const chosen = pickOpponentMove(await movesAt(repertoireId, fromFen, 'opponent'));
    if (!chosen) return undefined;
    const next: RepertoireEdge = { ...chosen, practiced: (chosen.practiced ?? 0) + 1 };
    await store.putEdges([next]);
    log.debug('practice.opponent', `The opponent plays ${next.san}.`, { san: next.san, ply: next.ply, practiced: next.practiced });
    return next;
  }

  async function checkUserMove(
    repertoireId: string,
    fromFen: string,
    san: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<PracticeCheck | undefined> {
    const expected = (await movesAt(repertoireId, fromFen, 'user'))[0];
    if (!expected) return undefined;
    const played = playMove(fromFen, san);
    if (!played) throw new Error(`${san} is not a legal move in this position.`);

    const why = await explainMove(store, guides, expected);
    let check: PracticeCheck;
    if (played.uci === expected.uci) {
      const counted: RepertoireEdge = { ...expected, practiced: (expected.practiced ?? 0) + 1 };
      await store.putEdges([counted]);
      check = { kind: 'repertoire', expected: counted };
    } else {
      const verdict = await judge.judge(fromFen, played.san, opts.signal ? { signal: opts.signal } : {});
      const kind = isPlayable(verdict) ? 'playable' : 'mistake';
      if (kind === 'mistake') await makeDueNow(repertoireId, expected.fromEpd);
      check = { kind, expected, verdict };
    }
    if (why) check.why = why;
    log.info('practice.move', practiceMessage(check, played.san), { kind: check.kind, ply: expected.ply, repertoireId });
    return check;
  }

  /** A mistake in practice means the position needs drilling again, starting now. */
  async function makeDueNow(repertoireId: string, fromEpd: string): Promise<void> {
    const id = cardId(repertoireId, fromEpd);
    const card = (await store.listCards({ repertoireId })).find((c) => c.id === id);
    if (!card) return;
    await store.putCards([{ ...card, fsrs: { ...card.fsrs, due: clock() } }]);
  }

  async function coverage(repertoireId: string): Promise<{ practiced: number; total: number }> {
    const opponent = (await store.listEdges(repertoireId)).filter((e) => e.side === 'opponent');
    return { practiced: opponent.filter((e) => (e.practiced ?? 0) >= 1).length, total: opponent.length };
  }

  return { nextOpponentMove, checkUserMove, coverage };
}

function practiceMessage(check: PracticeCheck, playedSan: string): string {
  switch (check.kind) {
    case 'repertoire':
      return `Played the repertoire move ${playedSan}.`;
    case 'playable':
      return `${playedSan} is playable; the repertoire move is ${check.expected.san}.`;
    case 'mistake':
      return `${playedSan} is a mistake here; the repertoire move is ${check.expected.san}.`;
  }
}
