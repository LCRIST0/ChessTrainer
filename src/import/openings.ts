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

export function sanTokens(pgn: string): string[] {
  return pgn
    .split(/\s+/)
    .filter((t) => t && !/^\d+\.+$/.test(t))
    .map((t) => t.replace(/^\d+\.+/, ''));
}

/** One bundled line: [eco, name, space-separated SAN, EPD of the final position]. */
export type OpeningRow = readonly [string, string, string, string];

/**
 * EPD -> opening, keeping the shortest listed line for a position (the
 * canonical name when several lines transpose); ties keep the first row.
 */
export function openingDataFromRows(rows: readonly OpeningRow[]): OpeningData {
  const data: Record<string, [string, string, number]> = {};
  for (const [eco, name, san, epd] of rows) {
    const ply = san ? san.split(' ').length : 0;
    const prev = data[epd];
    if (prev && prev[2] <= ply) continue;
    data[epd] = [eco, name, ply];
  }
  return data;
}

let bundledRows: Promise<readonly OpeningRow[]> | undefined;

/**
 * Lazily loads the bundled dataset (~600 KB, ~90 KB gzipped) as a separate
 * chunk, once for both the lookup and the catalog.
 */
export function loadBundledOpeningRows(): Promise<readonly OpeningRow[]> {
  bundledRows ??= import('./data/openings.json')
    .then((mod) => mod.default as unknown as readonly OpeningRow[])
    .catch((err: unknown) => {
      bundledRows = undefined; // allow a retry after a failed chunk load
      throw err;
    });
  return bundledRows;
}

let defaultLookup: Promise<OpeningLookup> | undefined;

export function loadDefaultOpeningLookup(): Promise<OpeningLookup> {
  if (defaultLookup) return defaultLookup;
  const done = log.time('openings.loaded', 'Opening names loaded.');
  defaultLookup = loadBundledOpeningRows()
    .then((rows) => {
      const data = openingDataFromRows(rows);
      const lookup = createOpeningLookup(data);
      done({ positions: Object.keys(data).length });
      return lookup;
    })
    .catch((err: unknown) => {
      defaultLookup = undefined;
      log.error('openings.load_failed', 'Opening names could not be loaded.', undefined, err);
      throw err;
    });
  return defaultLookup;
}
