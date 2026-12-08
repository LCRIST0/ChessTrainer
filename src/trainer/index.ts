// Public surface of the opening trainer for app wiring.
export {
  createRepertoireBuilder,
  pickExplorerCandidate,
  pickOpponentReplies,
  EXPLORER_MIN_GAMES,
  MIN_REPLY_SHARE,
  MAX_EXPLORER_CALLS,
  type RepertoireBuilderDeps,
} from './builder';
export { createTrainingService, isExpectedMove, gradeFor, startOfDay, type TrainingServiceDeps } from './training';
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
