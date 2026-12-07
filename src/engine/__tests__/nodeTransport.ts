/// <reference types="node" />
// Test-only: drives the npm `stockfish` build in-process under Node.
import { createRequire } from 'node:module';
import { createEmitter, splitLines, type UciTransport } from '../transport';

interface NodeStockfish {
  processCommand(cmd: string): void;
  terminate(): void;
}
interface StockfishFactory {
  (flavor: string, onLine: (line: string) => void): NodeStockfish;
  findEngine(flavor: string): string;
}

/** Returns null when the engine cannot be loaded, so callers can skip instead of fail. */
export function createNodeTransport(flavor = 'lite-single'): UciTransport | null {
  const lines = createEmitter<string>();
  let engine: NodeStockfish;
  try {
    const require = createRequire(import.meta.url);
    const factory = require('stockfish') as StockfishFactory;
    // The build's module object is single-use: a second instance from the cached
    // module fails to load its WASM, so each transport gets a fresh copy.
    delete require.cache[factory.findEngine(flavor)];
    engine = factory(flavor, (chunk) => {
      for (const line of splitLines(String(chunk))) lines.emit(line);
    });
  } catch {
    return null;
  }
  return {
    // Never forward `quit`: the build calls process.exit() on it, which would kill the test worker.
    send: (cmd) => {
      if (cmd.trim() !== 'quit') engine.processCommand(cmd);
    },
    onLine: (cb) => lines.add(cb),
    terminate: () => {
      engine.terminate();
      lines.clear();
    },
  };
}
