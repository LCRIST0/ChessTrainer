import type { OpeningCatalog, OpeningEntry } from '@/core/contracts';
import { getLogger } from '@/log';
import { loadBundledOpeningRows, type OpeningRow } from './openings';

const log = getLogger('openings');

export const DEFAULT_SEARCH_LIMIT = 20;

/** Text before the first ":" of an opening name. */
export function familyOf(name: string): string {
  return name.split(':')[0]?.trim() || name;
}

export function entryFromRow([eco, name, san, epd]: OpeningRow): OpeningEntry {
  return { eco, name, family: familyOf(name), sanMoves: san ? san.split(' ') : [], epd };
}

interface Indexed {
  entry: OpeningEntry;
  name: string;
  family: string;
  eco: string;
  /** name + eco, for multi-word queries ("caro advance", "b12 caro"). */
  haystack: string;
}

/**
 * Lower is better. Exact family first, so "french" lists the French Defense
 * before lines that merely mention it ("Horwitz Defense: French...").
 */
function rank(item: Indexed, q: string, words: readonly string[]): number | undefined {
  if (item.family === q) return 0;
  if (item.eco === q) return 1;
  if (item.family.startsWith(q)) return 2;
  if (item.name.startsWith(q)) return 3;
  if (item.name.includes(q)) return 4;
  if (words.length > 0 && words.every((w) => item.haystack.includes(w))) return 5;
  return undefined;
}

export function createCatalogFromRows(rows: readonly OpeningRow[]): OpeningCatalog {
  const items: Indexed[] = rows.map((row) => {
    const entry = entryFromRow(row);
    const name = entry.name.toLowerCase();
    return { entry, name, family: entry.family.toLowerCase(), eco: entry.eco.toLowerCase(), haystack: `${name} ${entry.eco.toLowerCase()}` };
  });
  const byEpd = new Map<string, OpeningEntry>();
  for (const { entry } of items) {
    // Same rule as the opening lookup: the shortest listed line names a position.
    const prev = byEpd.get(entry.epd);
    if (!prev || entry.sanMoves.length < prev.sanMoves.length) byEpd.set(entry.epd, entry);
  }

  return {
    async search(text: string, limit: number = DEFAULT_SEARCH_LIMIT): Promise<OpeningEntry[]> {
      const q = text.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!q || limit <= 0) return [];
      const words = q.split(' ');
      const hits: { item: Indexed; tier: number }[] = [];
      for (const item of items) {
        const tier = rank(item, q, words);
        if (tier !== undefined) hits.push({ item, tier });
      }
      hits.sort(
        (a, b) =>
          a.tier - b.tier ||
          a.item.entry.sanMoves.length - b.item.entry.sanMoves.length ||
          a.item.entry.name.localeCompare(b.item.entry.name),
      );
      // Upstream lists some names several times (different move orders): show the
      // shortest line once, since the user picks an opening, not a move order.
      const seen = new Set<string>();
      const out: OpeningEntry[] = [];
      for (const { item } of hits) {
        if (seen.has(item.name)) continue;
        seen.add(item.name);
        out.push(item.entry);
        if (out.length >= limit) break;
      }
      return out;
    },
    async byEpd(epd: string): Promise<OpeningEntry | undefined> {
      return byEpd.get(epd);
    },
  };
}

/**
 * The catalog over the bundled Lichess chess-openings data. The data loads on
 * the first call (shared with the opening lookup), not at startup. EPDs are the
 * first four FEN fields as chess.js writes them (see openings.ts epdOf).
 */
export function createOpeningCatalog(load: () => Promise<readonly OpeningRow[]> = loadBundledOpeningRows): OpeningCatalog {
  let catalog: Promise<OpeningCatalog> | undefined;
  const ready = (): Promise<OpeningCatalog> => {
    if (catalog) return catalog;
    const done = log.time('catalog.loaded', 'Opening catalog loaded.');
    catalog = load()
      .then((rows) => {
        const c = createCatalogFromRows(rows);
        done({ openings: rows.length });
        return c;
      })
      .catch((err: unknown) => {
        catalog = undefined; // retry on the next call
        log.error('catalog.load_failed', 'The opening catalog could not be loaded.', undefined, err);
        throw err;
      });
    return catalog;
  };
  return {
    search: async (text, limit) => (await ready()).search(text, limit),
    byEpd: async (epd) => (await ready()).byEpd(epd),
  };
}
