// Public surface of the opening trainer for app wiring.
export {
  createRepertoireBuilder,
  pickExplorerCandidate,
  pickOpponentReplies,
  EXPLORER_MIN_GAMES,
  MIN_REPLY_SHARE,
  MAX_EXPLORER_CALLS,
  replaceFlaggedMoves,
  type RepertoireBuilderDeps,
} from './builder';
export {
  createTrainingService,
  isExpectedMove,
  isPlayable,
  explainMove,
  gradeFor,
  startOfDay,
  type TrainingServiceDeps,
} from './training';
export { createPracticeService, compareOpponentMoves, pickOpponentMove, type PracticeServiceDeps } from './practice';
export {
  INITIAL_FEN,
  epdFromFen,
  edgeId,
  cardId,
  walkTree,
  deriveCards,
  edgesOnlyReachableThrough,
  startEpd,
  normalizeSan,
  describeLine,
} from './tree';
