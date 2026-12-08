import { Chess } from 'chess.js';
import type { GuideLibrary } from '@/core/contracts';
import type { OpeningGuide, Repertoire } from '@/core/types';
import { getLogger } from '@/log';
import { familyOf } from '@/import/catalog';
import { epdOf } from '@/import/openings';

const log = getLogger('openings');

export interface GuideExplanation {
  why: string;
  guideId: string;
}

/** EPD of the position before a move -> UCI of that move -> explanation. */
export type ExplainIndex = Map<string, Map<string, GuideExplanation>>;

export interface GuideLibraryOptions {
  /** Defaults to a dynamic import of the bundled guides, so they stay out of the main bundle. */
  load?: () => Promise<OpeningGuide[]>;
}

export function loadBundledGuides(): Promise<OpeningGuide[]> {
  return import('./data').then((mod) => mod.GUIDES);
}

/** Replays SAN from the initial position; undefined if any move is illegal. */
export function replay(sanMoves: readonly string[]): Chess | undefined {
  const chess = new Chess();
  try {
    for (const san of sanMoves) chess.move(san);
  } catch {
    return undefined;
  }
  return chess;
}

/**
 * The index key and UCI of `san` played from `fen` (EPD or full FEN). Reloading
 * through chess.js normalizes the en-passant field, so an EPD written by another
 * tool still finds the key chess.js produced. Undefined for a bad position or move.
 */
export function resolveMove(fen: string, san: string): { epd: string; uci: string } | undefined {
  try {
    const chess = new Chess(fen);
    const epd = epdOf(chess);
    const m = chess.move(san);
    return { epd, uci: m.from + m.to + (m.promotion ?? '') };
  } catch {
    return undefined;
  }
}

/**
 * Keyed by position, not move order, so a line reached by transposition still
 * finds its explanation. The first guide to explain a move keeps it.
 */
export function buildExplainIndex(guides: readonly OpeningGuide[]): ExplainIndex {
  const index: ExplainIndex = new Map();
  for (const guide of guides) {
    const chess = new Chess();
    for (const { san, why } of guide.mainLine) {
      const epd = epdOf(chess);
      let move;
      try {
        move = chess.move(san);
      } catch {
        // validateGuides reports this; explain whatever came before it.
        log.warn('guides.illegal_move', 'A guide contains an illegal move; the rest of its line is skipped.', { guideId: guide.id, san });
        break;
      }
      const uci = move.from + move.to + (move.promotion ?? '');
      let byUci = index.get(epd);
      if (!byUci) index.set(epd, (byUci = new Map()));
      if (!byUci.has(uci)) byUci.set(uci, { why, guideId: guide.id });
    }
  }
  return index;
}

/**
 * EPDs of the main-line positions from the opening's defining position on.
 * Earlier positions (after 1.e4, say) are shared by many openings, so they
 * must not make a repertoire match this guide.
 */
function openingEpds(guide: OpeningGuide): Set<string> {
  const epds = new Set<string>();
  const chess = new Chess();
  for (const [i, { san }] of guide.mainLine.entries()) {
    try {
      chess.move(san);
    } catch {
      break;
    }
    if (i + 1 >= Math.max(1, guide.startSan.length)) epds.add(epdOf(chess));
  }
  return epds;
}

function isPrefix(prefix: readonly string[], of: readonly string[]): boolean {
  return prefix.length <= of.length && prefix.every((san, i) => san === of[i]);
}

/**
 * Lower is better: [tier, tie-break]. Tier 0: same family name. Tier 1: the
 * repertoire starts inside the guide's line. Tier 2: the repertoire starts
 * earlier than the guide (a broad repertoire, a narrower guide).
 */
function matchScore(guide: OpeningGuide, rep: Repertoire, repEpd: string | undefined): [number, number] | undefined {
  const specificity = -guide.startSan.length; // prefer the most specific guide
  if (familyOf(rep.name).toLowerCase() === guide.family.toLowerCase()) {
    return [0, isPrefix(guide.startSan, rep.startSan) ? specificity : 100 + specificity];
  }
  if (rep.startSan.length === 0) return undefined; // no moves: nothing else to go on
  if ((guide.startSan.length > 0 && isPrefix(guide.startSan, rep.startSan)) || (repEpd && openingEpds(guide).has(repEpd))) {
    return [1, specificity];
  }
  if (isPrefix(rep.startSan, guide.startSan)) return [2, guide.startSan.length];
  return undefined;
}

export function bestGuideFor(guides: readonly OpeningGuide[], rep: Repertoire): OpeningGuide | undefined {
  const chess = replay(rep.startSan);
  const repEpd = chess ? epdOf(chess) : undefined;
  let best: { guide: OpeningGuide; score: [number, number] } | undefined;
  for (const guide of guides) {
    if (guide.color !== rep.color) continue;
    const score = matchScore(guide, rep, repEpd);
    if (!score) continue;
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) best = { guide, score };
  }
  return best?.guide;
}

interface Loaded {
  guides: OpeningGuide[];
  byId: Map<string, OpeningGuide>;
  index: ExplainIndex;
}

export function createGuideLibrary({ load = loadBundledGuides }: GuideLibraryOptions = {}): GuideLibrary {
  let loaded: Promise<Loaded> | undefined;
  const ready = (): Promise<Loaded> => {
    if (loaded) return loaded;
    const done = log.time('guides.loaded', 'Opening guides loaded.');
    loaded = load()
      .then((guides) => {
        const result: Loaded = {
          guides,
          byId: new Map(guides.map((g) => [g.id, g])),
          index: buildExplainIndex(guides),
        };
        done({ count: guides.length });
        return result;
      })
      .catch((err: unknown) => {
        loaded = undefined; // a failed chunk load can succeed on the next call
        log.error('guides.load_failed', 'The opening guides could not be loaded.', undefined, err);
        throw err;
      });
    return loaded;
  };

  return {
    list: async () => (await ready()).guides,
    get: async (id) => (await ready()).byId.get(id),
    forRepertoire: async (rep) => bestGuideFor((await ready()).guides, rep),
    async explain(fromEpd, san) {
      const { index } = await ready();
      const move = resolveMove(fromEpd, san);
      return move ? index.get(move.epd)?.get(move.uci) : undefined;
    },
  };
}
