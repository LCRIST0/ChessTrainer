// In-memory Learn/Practice services for demo mode and UI tests: a guide
// library over the mock guides, a deterministic "engine" judge, and a practice
// service that rotates through opponent replies.

import { Chess } from 'chess.js';
import { DEEP_DEPTH, LABEL_THRESHOLDS } from '@/core/constants';
import type { GuideLibrary, MoveJudge, MoveVerdict, PracticeService, RepertoireStore } from '@/core/contracts';
import type { MoveLabel, OpeningGuide, PositionEval, Repertoire } from '@/core/types';
import { hash } from './buildFixtures';
import { fakeExplorerAnswer, theoryAt } from './mockTrainer';
import { epdOf, playTyped, sameSan, sideToMove } from '../lib/openings';

const familyOf = (name: string) => name.split(':')[0]!.trim();
const startsWith = (line: readonly string[], prefix: readonly string[]) =>
  prefix.length > 0 && prefix.length <= line.length && prefix.every((san, i) => sameSan(san, line[i]!));

export function createMockGuides(guides: readonly OpeningGuide[]): GuideLibrary {
  // Position + move → reasons; the guide teaching the side that moves comes first,
  // so 1.e4 is explained by the White guide rather than by the Black one.
  const index = new Map<string, { why: string; guideId: string; own: boolean }[]>();
  for (const g of guides) {
    const chess = new Chess();
    for (const m of g.mainLine) {
      const key = `${epdOf(chess.fen())}|${m.san}`;
      const own = sideToMove(chess.fen()) === g.color;
      const list = index.get(key) ?? [];
      list.push({ why: m.why, guideId: g.id, own });
      list.sort((a, b) => Number(b.own) - Number(a.own));
      index.set(key, list);
      chess.move(m.san);
    }
  }
  return {
    async list() {
      return [...guides];
    },
    async get(id) {
      return guides.find((g) => g.id === id);
    },
    async forRepertoire(rep: Repertoire) {
      return guides.find(
        (g) => g.color === rep.color && (familyOf(rep.name) === g.family || startsWith(rep.startSan, g.startSan)),
      );
    },
    async explain(fromEpd, san) {
      for (const [key, list] of index) {
        const [epd, move] = [key.slice(0, key.lastIndexOf('|')), key.slice(key.lastIndexOf('|') + 1)];
        if (epd === fromEpd && sameSan(move, san) && list[0]) return { why: list[0].why, guideId: list[0].guideId };
      }
      return undefined;
    },
  };
}

// ---------- judge ----------

/** A known loss for a move, e.g. a replaced repertoire move, so the mock agrees with its own warnings. */
export type KnownLoss = (fromEpd: string, san: string) => { winProbLoss: number; bestSan: string } | undefined;

function labelFor(loss: number): MoveLabel {
  if (loss <= 0) return 'best';
  if (loss < LABEL_THRESHOLDS.inaccuracy) return 'good';
  if (loss < LABEL_THRESHOLDS.mistake) return 'inaccuracy';
  if (loss < LABEL_THRESHOLDS.blunder) return 'mistake';
  return 'blunder';
}

/**
 * Deterministic stand-in for the engine. Best move: the most played theory move
 * (or the fake explorer's top move off-book). Other theory moves lose 1–4%
 * (playable); off-book moves lose 6–20%, except the explorer's top three where
 * no theory exists.
 */
export function mockVerdict(fen: string, san: string, known?: KnownLoss): MoveVerdict {
  const played = playTyped(fen, san);
  if (!played) throw new Error(`${san} is not a legal move in this position.`);
  const epd = epdOf(fen);
  const ranked = fakeExplorerAnswer({ fen, rating: 1500 }, 0).moves;
  const theory = theoryAt(epd);
  const h = hash(`${epd}|${played.san}`);
  const override = known?.(epd, played.san);
  let bestSan = override?.bestSan ?? ranked[0]?.san ?? played.san;
  let loss: number;
  if (override) {
    loss = override.winProbLoss;
  } else if (sameSan(played.san, bestSan)) {
    loss = 0;
  } else if (theory?.has(played.san) || (!theory && ranked.slice(0, 3).some((m) => sameSan(m.san, played.san)))) {
    loss = 0.01 + (h % 30) / 1000;
  } else {
    loss = 0.06 + (h % 15) / 100;
  }
  const best = playTyped(fen, bestSan) ?? played;
  bestSan = best.san;
  // Rough centipawn picture from White's view: a small edge for White, minus the loss for the mover.
  const bestCp = 10 + (hash(epd) % 40);
  const lossCp = Math.round(loss * 900);
  const afterCp = sideToMove(fen) === 'white' ? bestCp - lossCp : bestCp + lossCp;
  const evalAt = (at: string, cp: number): PositionEval => ({ fen: at, cp, depth: DEEP_DEPTH });
  return {
    san: played.san,
    uci: played.uci,
    winProbLoss: loss,
    label: labelFor(loss),
    bestSan,
    bestUci: best.uci,
    after: evalAt(played.fen, afterCp),
    best: evalAt(best.fen, bestCp),
  };
}

const abortError = () => new DOMException('The request was cancelled.', 'AbortError');

export function createMockJudge(delayMs: number, known?: KnownLoss): MoveJudge {
  return {
    judge(fen, san, opts = {}) {
      return new Promise((resolve, reject) => {
        const { signal } = opts;
        if (signal?.aborted) return reject(abortError());
        const finish = () => {
          signal?.removeEventListener('abort', onAbort);
          try {
            resolve(mockVerdict(fen, san, known));
          } catch (err) {
            reject(err);
          }
        };
        const timer = setTimeout(finish, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(abortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}

// ---------- practice ----------

export function createMockPractice(deps: { store: RepertoireStore; guides: GuideLibrary; judge: MoveJudge }): PracticeService {
  const { store, guides, judge } = deps;
  return {
    async nextOpponentMove(repertoireId, fromFen) {
      const epd = epdOf(fromFen);
      const replies = (await store.listEdges(repertoireId))
        .filter((e) => e.fromEpd === epd && e.side === 'opponent')
        .sort((a, b) => (a.practiced ?? 0) - (b.practiced ?? 0) || (b.share ?? 0) - (a.share ?? 0) || a.san.localeCompare(b.san));
      const chosen = replies[0];
      if (!chosen) return undefined;
      const next = { ...chosen, practiced: (chosen.practiced ?? 0) + 1 };
      await store.putEdges([next]);
      return next;
    },
    async checkUserMove(repertoireId, fromFen, san, opts = {}) {
      const epd = epdOf(fromFen);
      const expected = (await store.listEdges(repertoireId)).find((e) => e.fromEpd === epd && e.side === 'user');
      if (!expected) return undefined;
      const why = (await guides.explain(epd, expected.san))?.why ?? expected.note;
      if (sameSan(san, expected.san)) return { kind: 'repertoire', expected, why };
      const verdict = await judge.judge(fromFen, san, { signal: opts.signal });
      const kind = verdict.winProbLoss < LABEL_THRESHOLDS.inaccuracy ? 'playable' : 'mistake';
      if (kind === 'mistake') {
        const card = (await store.listCards({ repertoireId })).find((c) => c.fromEpd === epd);
        if (card) await store.putCards([{ ...card, fsrs: { ...card.fsrs, due: Math.min(card.fsrs.due, Date.now()) } }]);
      }
      return { kind, expected, verdict, why };
    },
    async coverage(repertoireId) {
      const replies = (await store.listEdges(repertoireId)).filter((e) => e.side === 'opponent');
      return { practiced: replies.filter((e) => (e.practiced ?? 0) > 0).length, total: replies.length };
    },
  };
}
