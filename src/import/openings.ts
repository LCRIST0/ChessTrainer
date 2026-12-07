import { Chess } from 'chess.js';
import type { OpeningLookup, OpeningMatch } from '@/core/contracts';
import { getLogger } from '@/log';

const log = getLogger('openings');

/** EPD -> [eco, name, plyCount of the reference line]. */
export type OpeningData = Record<string, readonly [string, string, number]>;

/** Named openings never run deeper than this in the Lichess dataset. */
export const MAX_OPENING_PLIES = 40;

/**
 * Position key: the first four FEN fields. Move counters are dropped so a
 * transposition (same position, different move order) hits the same entry.
 * Must match scripts/build-openings.mjs, which uses chess.js the same way
 * (chess.js only sets the en-passant square when a capture is legal).
 */
export function epdOf(chess: Chess): string {
  return chess.fen().split(' ').slice(0, 4).join(' ');
}

export function createOpeningLookup(data: OpeningData): OpeningLookup {
  return {
    match(sanMoves: string[]): OpeningMatch | undefined {
      const chess = new Chess();
      let best: OpeningMatch | undefined;
      const limit = Math.min(sanMoves.length, MAX_OPENING_PLIES);
      for (let i = 0; i < limit; i++) {
        try {
          chess.move(sanMoves[i] as string);
        } catch {
          break; // Illegal SAN: keep whatever matched before it.
        }
        const hit = data[epdOf(chess)];
        if (hit) best = { eco: hit[0], name: hit[1], ply: i + 1 };
      }
      return best;
    },
  };
}

/**
 * Builds a lookup from short reference lines ("1. e4 e5 2. Nf3" or SAN arrays).
 * Used by tests and for small custom datasets; the bundled data is prebuilt.
 */
export function buildOpeningData(
  entries: { eco: string; name: string; moves: string[] | string }[],
): OpeningData {
  const data: Record<string, [string, string, number]> = {};
  for (const e of entries) {
    const moves = typeof e.moves === 'string' ? sanTokens(e.moves) : e.moves;
    const chess = new Chess();
    for (const san of moves) chess.move(san);
    data[epdOf(chess)] = [e.eco, e.name, moves.length];
  }
  return data;
}

function sanTokens(pgn: string): string[] {
  return pgn
    .split(/\s+/)
    .filter((t) => t && !/^\d+\.+$/.test(t))
    .map((t) => t.replace(/^\d+\.+/, ''));
}

let defaultLookup: Promise<OpeningLookup> | undefined;

/** Lazily loads the bundled dataset (~470 KB) as a separate chunk. */
export function loadDefaultOpeningLookup(): Promise<OpeningLookup> {
  if (defaultLookup) return defaultLookup;
  const done = log.time('openings.loaded', 'Opening names loaded.');
  defaultLookup = import('./data/openings.json')
    .then((mod) => {
      const data = mod.default as unknown as OpeningData;
      const lookup = createOpeningLookup(data);
      done({ positions: Object.keys(data).length });
      return lookup;
    })
    .catch((err: unknown) => {
      defaultLookup = undefined; // allow a retry after a failed chunk load
      log.error('openings.load_failed', 'Opening names could not be loaded.', undefined, err);
      throw err;
    });
  return defaultLookup;
}
