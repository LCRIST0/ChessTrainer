// Public surface of the engine module for app wiring.
export { createBrowserEngine, StockfishEngine, ENGINE_IDS, type StockfishOptions } from './stockfishEngine';
export { createWorkerTransport, type UciTransport } from './transport';
export { GameAnalyzer, ReplayError, replayGame, summarize, type AnalyzerOptions } from './analyzer';
export { PersistentAnalysisQueue, type AnalysisQueueDeps } from './queue';
export { MemoryQueueStore } from './memoryQueueStore';
export { classifyPhase } from './phase';
export { labelMove } from './labels';
export { moveAccuracy, gameAccuracy } from './accuracy';
export { cpToWinProb, winProbFor, winProbWhite } from './winProb';
export { isAbortError } from './abort';
