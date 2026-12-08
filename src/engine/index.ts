// Public surface of the engine module for app wiring.
export { createBrowserEngine, StockfishEngine, ENGINE_IDS, type StockfishOptions } from './stockfishEngine';
export { createWorkerTransport, type UciTransport } from './transport';
export { GameAnalyzer, ReplayError, replayGame, type AnalyzerOptions } from './analyzer';
export { rebuildSummary, summarize } from './summary';
export { PersistentAnalysisQueue, type AnalysisQueueDeps } from './queue';
export { MemoryQueueStore } from './memoryQueueStore';
export { classifyPhase } from './phase';
export { labelMove } from './labels';
export { moveAccuracy, gameAccuracy } from './accuracy';
export { cpToWinProb, winProbFor, winProbWhite } from './winProb';
export { isAbortError } from './abort';
export { createMoveJudge, JUDGE_CACHE_SIZE, type MoveJudgeDeps } from './judge';
