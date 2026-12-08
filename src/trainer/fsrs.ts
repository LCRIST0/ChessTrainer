// Bridges our stored FsrsState (epoch ms) and ts-fsrs Card (Date objects).
// ts-fsrs 6 still ships the classic `fsrs().next()` API (marked deprecated in
// favor of an async scheduler); it is synchronous and deterministic, which keeps
// reviews simple and testable.

import { createEmptyCard, fsrs, Rating, type Card, type FSRS, type Grade } from 'ts-fsrs';
import { DAY_MS } from '@/core/constants';
import type { FsrsState, ReviewGrade } from '@/core/types';

/** Default FSRS parameters; fuzz off so the same answers always give the same schedule. */
export function createScheduler(): FSRS {
  return fsrs({ enable_fuzz: false });
}

export function emptyFsrsState(now: number): FsrsState {
  return fromFsrsCard(createEmptyCard(new Date(now)), now);
}

export function toFsrsCard(s: FsrsState): Card {
  const card: Card = {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state,
  };
  if (s.lastReview !== undefined) card.last_review = new Date(s.lastReview);
  return card;
}

/**
 * ts-fsrs 6 no longer stores elapsed days on the card, so we keep our own:
 * whole days between the previous review and this one.
 */
export function fromFsrsCard(card: Card, now: number, previousReview?: number): FsrsState {
  const state: FsrsState = {
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: previousReview === undefined ? 0 : Math.max(0, Math.floor((now - previousReview) / DAY_MS)),
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as FsrsState['state'],
  };
  if (card.last_review) state.lastReview = card.last_review.getTime();
  return state;
}

export const GRADE_TO_RATING: Record<ReviewGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

/** Runs one FSRS review and returns the new state. */
export function scheduleReview(scheduler: FSRS, s: FsrsState, grade: ReviewGrade, now: number): FsrsState {
  const { card } = scheduler.next(toFsrsCard(s), new Date(now), GRADE_TO_RATING[grade]);
  return fromFsrsCard(card, now, s.lastReview);
}
