// Spaced-repetition drills over repertoire cards (FSRS via ts-fsrs), plus
// feedback from real games: deviations make cards due, unknown replies are kept.

import { NEW_CARDS_PER_DAY, REPERTOIRE_MAX_MOVES, DAY_MS, LABEL_THRESHOLDS } from '@/core/constants';
import type {
  GameFeedback,
  GuideLibrary,
  MoveJudge,
  MoveVerdict,
  RepertoireStore,
  ReviewOutcome,
  TrainingService,
  TrainingSummary,
} from '@/core/contracts';
import type { Game, ReviewGrade, ReviewLog, TrainingCard, UncoveredReply } from '@/core/types';
import { getLogger } from '@/log';
import { createScheduler, scheduleReview } from './fsrs';
import { cardId, edgeId, epdFromFen, indexByFrom, INITIAL_FEN, normalizeSan, playMove, repertoireIdOf } from './tree';

const log = getLogger('app');

export interface TrainingServiceDeps {
  store: RepertoireStore;
  /** Judges moves that differ from the repertoire; without it every other move is wrong. */
  judge?: MoveJudge;
  /** Source of the "why" shown with the repertoire move; falls back to the user's note. */
  guides?: GuideLibrary;
  now?: () => number;
}

/** A move the engine finds fine: below the inaccuracy threshold. */
export function isPlayable(verdict: Pick<MoveVerdict, 'winProbLoss'>): boolean {
  return verdict.winProbLoss < LABEL_THRESHOLDS.inaccuracy;
}

/**
 * Why the repertoire move is played: a guide's explanation of that move from
 * that position, else the user's own note on the edge.
 */
export async function explainMove(
  store: RepertoireStore,
  guides: GuideLibrary | undefined,
  at: { repertoireId: string; fromEpd: string; san: string; uci: string },
): Promise<string | undefined> {
  if (guides) {
    try {
      const found = await guides.explain(at.fromEpd, at.san);
      if (found?.why) return found.why;
    } catch (err) {
      log.warn('trainer.explain_failed', 'Could not read the opening guides; showing your note instead.', { repertoireId: at.repertoireId }, err);
    }
  }
  const id = edgeId(at.repertoireId, at.fromEpd, at.uci);
  const edge = (await store.listEdges(at.repertoireId)).find((e) => e.id === id);
  return edge?.note;
}

/** Local midnight: "today" follows the user's clock, not UTC. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function isMissed(c: TrainingCard): boolean {
  return c.missedInGameAt !== undefined;
}

/** Shallower positions first, so a line is learned in the order it is played. */
function newCardOrder(a: TrainingCard, b: TrainingCard): number {
  return a.lineSan.length - b.lineSan.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * True when the played move is the expected one. Both moves are resolved on
 * the board when possible, so "Nf3+", "0-0" or UCI "g1f3" still match.
 */
export function isExpectedMove(card: Pick<TrainingCard, 'fromFen' | 'expectedSan' | 'expectedUci'>, played: string): boolean {
  const m = playMove(card.fromFen, played);
  if (m) return m.uci === card.expectedUci;
  return normalizeSan(played) === normalizeSan(card.expectedSan);
}

export function gradeFor(correct: boolean, usedHint: boolean): ReviewGrade {
  if (!correct) return 'again';
  return usedHint ? 'hard' : 'good';
}

export function createTrainingService(deps: TrainingServiceDeps): TrainingService {
  const { store, judge, guides } = deps;
  const clock = deps.now ?? Date.now;
  const scheduler = createScheduler();

  /** Cards whose first review ever happened today (across all repertoires). */
  async function newIntroducedToday(now: number): Promise<number> {
    const dayStart = startOfDay(now);
    const today = await store.listReviewLogs({ since: dayStart });
    const ids = [...new Set(today.filter((l) => l.at < dayStart + DAY_MS).map((l) => l.cardId))];
    let count = 0;
    for (const id of ids) {
      const logs = await store.listReviewLogs({ cardId: id });
      if (!logs.some((l) => l.at < dayStart)) count++;
    }
    return count;
  }

  async function collectDue(repertoireId: string | undefined, now: number) {
    const cards = await store.listCards(repertoireId ? { repertoireId } : undefined);
    const missed = cards.filter(isMissed).sort((a, b) => a.missedInGameAt! - b.missedInGameAt! || a.fsrs.due - b.fsrs.due);
    const due = cards
      .filter((c) => !isMissed(c) && c.fsrs.state !== 0 && c.fsrs.due <= now)
      .sort((a, b) => a.fsrs.due - b.fsrs.due);
    const fresh = cards.filter((c) => !isMissed(c) && c.fsrs.state === 0).sort(newCardOrder);
    const allowance = Math.max(0, NEW_CARDS_PER_DAY - (await newIntroducedToday(now)));
    return { cards, missed, due, fresh, newToday: fresh.slice(0, allowance) };
  }

  async function dueCards(opts: { repertoireId?: string; now?: number; limit?: number } = {}): Promise<TrainingCard[]> {
    const now = opts.now ?? clock();
    const { missed, due, newToday } = await collectDue(opts.repertoireId, now);
    const list = [...missed, ...due, ...newToday];
    return opts.limit !== undefined ? list.slice(0, Math.max(0, opts.limit)) : list;
  }

  async function findCard(id: string): Promise<TrainingCard> {
    const own = await store.listCards({ repertoireId: repertoireIdOf(id) });
    const card = own.find((c) => c.id === id) ?? (await store.listCards()).find((c) => c.id === id);
    if (!card) throw new Error('This training card no longer exists.');
    return card;
  }

  /** Engine verdict on a move that is not the repertoire move; undefined if illegal or the engine failed. */
  async function judgeOther(card: TrainingCard, playedSan: string): Promise<MoveVerdict | undefined> {
    if (!judge || !playMove(card.fromFen, playedSan)) return undefined;
    try {
      return await judge.judge(card.fromFen, playedSan);
    } catch (err) {
      log.warn('trainer.judge_failed', 'Could not check your move with the engine; counting it as wrong.', { cardId: card.id }, err);
      return undefined;
    }
  }

  async function review(id: string, playedSan: string, opts: { now?: number; usedHint?: boolean } = {}): Promise<ReviewOutcome> {
    const now = opts.now ?? clock();
    const card = await findCard(id);
    const correct = isExpectedMove(card, playedSan);
    const verdict = correct ? undefined : await judgeOther(card, playedSan);
    const playable = verdict !== undefined && isPlayable(verdict);
    // A playable alternative is not a mistake, but the repertoire move still was not recalled.
    const grade = playable ? 'hard' : gradeFor(correct, opts.usedHint ?? false);
    const fsrs = scheduleReview(scheduler, card.fsrs, grade, now);
    const next: TrainingCard = { ...card, fsrs };
    if (correct) delete next.missedInGameAt;
    await store.putCards([next]);
    await store.addReviewLog({ cardId: id, at: now, grade, playedSan, correct, source: 'drill' });
    const why = await explainMove(store, guides, {
      repertoireId: card.repertoireId,
      fromEpd: card.fromEpd,
      san: card.expectedSan,
      uci: card.expectedUci,
    });
    const message = correct
      ? `Correct: ${card.expectedSan}.`
      : playable
        ? `Playable: ${playedSan} is fine, but the repertoire move is ${card.expectedSan}.`
        : `Wrong move: expected ${card.expectedSan}, played ${playedSan}.`;
    log.info('trainer.review', message, {
      cardId: id,
      correct,
      playable,
      grade,
      nextDueInDays: Math.round(((fsrs.due - now) / DAY_MS) * 100) / 100,
      ...(verdict ? { winProbLoss: Math.round(verdict.winProbLoss * 1000) / 1000 } : {}),
    });
    const outcome: ReviewOutcome = { correct, expectedSan: card.expectedSan, grade, nextDue: fsrs.due };
    if (playable) outcome.playable = true;
    if (verdict) outcome.verdict = verdict;
    if (why) outcome.why = why;
    return outcome;
  }

  async function summary(opts: { repertoireId?: string; now?: number } = {}): Promise<TrainingSummary> {
    const now = opts.now ?? clock();
    const { cards, missed, due, fresh, newToday } = await collectDue(opts.repertoireId, now);
    const dueNow = missed.length + due.length + newToday.length;
    const result: TrainingSummary = {
      dueNow,
      newToday: newToday.length,
      learning: cards.filter((c) => c.fsrs.state === 1 || c.fsrs.state === 3).length,
      review: cards.filter((c) => c.fsrs.state === 2).length,
      total: cards.length,
    };
    if (dueNow === 0) {
      const upcoming = cards.filter((c) => c.fsrs.state !== 0 && c.fsrs.due > now).map((c) => c.fsrs.due);
      // New cards held back by the daily cap become available tomorrow.
      if (fresh.length > 0) upcoming.push(startOfDay(now) + DAY_MS);
      if (upcoming.length > 0) result.nextDue = Math.min(...upcoming);
    }
    return result;
  }

  async function applyGameFeedback(game: Game): Promise<GameFeedback> {
    const now = clock();
    const feedback: GameFeedback = { gameId: game.id, deviations: [], uncovered: [] };
    const reps = (await store.listRepertoires()).filter((r) => r.color === game.playerColor);
    if (reps.length === 0) return feedback;

    const trees = await Promise.all(reps.map(async (r) => ({ rep: r, byFrom: indexByFrom(await store.listEdges(r.id)) })));
    // A move another same-color repertoire plays here is a choice between repertoires, not a mistake.
    const playedElsewhere = (repId: string, epd: string, uci: string) =>
      trees.some((t) => t.rep.id !== repId && (t.byFrom.get(epd) ?? []).some((e) => e.side === 'user' && e.uci === uci));

    const maxPly = REPERTOIRE_MAX_MOVES * 2;
    const cardsToPut: TrainingCard[] = [];
    const logs: ReviewLog[] = [];
    const uncoveredToPut: UncoveredReply[] = [];

    for (const { rep, byFrom } of trees) {
      let fen = INITIAL_FEN;
      for (let i = 0; i < game.sanMoves.length; i++) {
        const ply = i + 1;
        const played = playMove(fen, game.sanMoves[i]!);
        if (!played) break;
        const epd = epdFromFen(fen);
        const out = byFrom.get(epd) ?? [];
        const userTurn = (ply % 2 === 1 ? 'white' : 'black') === rep.color;

        if (userTurn) {
          const expected = out.find((e) => e.side === 'user');
          if (!expected) break;
          if (expected.uci !== played.uci) {
            if (!playedElsewhere(rep.id, epd, played.uci)) {
              feedback.deviations.push({ cardId: cardId(rep.id, epd), ply, playedSan: played.san, expectedSan: expected.san });
            }
            break;
          }
        } else if (!out.some((e) => e.side === 'opponent' && e.uci === played.uci)) {
          // The user's move led here, so the tree owes an answer to this reply.
          if (ply <= maxPly) {
            uncoveredToPut.push({
              id: `${rep.id}:${epd}:${played.san}`,
              repertoireId: rep.id,
              fromEpd: epd,
              fromFen: fen,
              san: played.san,
              ply,
              gameId: game.id,
              seenAt: now,
              count: 1,
            });
          }
          break;
        }
        fen = played.toFen;
      }
    }

    if (feedback.deviations.length > 0) {
      const ids = new Set(feedback.deviations.map((d) => d.cardId));
      const cards = (await store.listCards()).filter((c) => ids.has(c.id));
      for (const c of cards) cardsToPut.push({ ...c, missedInGameAt: now, fsrs: { ...c.fsrs, due: now } });
      // A user move without a card (unreachable leftover) is not something to train.
      feedback.deviations = feedback.deviations.filter((d) => cards.some((c) => c.id === d.cardId));
      for (const d of feedback.deviations) {
        logs.push({ cardId: d.cardId, at: now, grade: 'again', playedSan: d.playedSan, correct: false, source: 'game' });
      }
      if (cardsToPut.length > 0) await store.putCards(cardsToPut);
      for (const l of logs) await store.addReviewLog(l);
    }

    if (uncoveredToPut.length > 0) {
      const existing = new Map((await store.listUncovered()).map((u) => [u.id, u]));
      const merged = uncoveredToPut.map((u) => {
        const old = existing.get(u.id);
        if (!old) return u;
        // Applying the same game twice must not inflate the count.
        if (old.gameId === u.gameId) return old;
        return { ...u, count: old.count + 1 };
      });
      await store.putUncovered(merged);
      feedback.uncovered = merged;
    }

    log.info('trainer.game_feedback', `Compared game ${game.id} with your repertoires.`, {
      gameId: game.id,
      repertoires: reps.length,
      deviations: feedback.deviations.length,
      uncovered: feedback.uncovered.length,
    });
    return feedback;
  }

  return { dueCards, review, summary, applyGameFeedback };
}
