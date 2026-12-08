import { Chess } from 'chess.js';
import type { OpeningGuide } from '@/core/types';
import { familyOf } from '@/import/catalog';
import { loadBundledOpeningRows, type OpeningRow } from '@/import/openings';

/** Every family name in the opening catalog's data. */
export function familiesOf(rows: readonly OpeningRow[]): Set<string> {
  return new Set(rows.map(([, name]) => familyOf(name)));
}

export async function loadCatalogFamilies(): Promise<Set<string>> {
  return familiesOf(await loadBundledOpeningRows());
}

const blank = (s: unknown): boolean => typeof s !== 'string' || s.trim() === '';

function checkList(label: string, items: readonly string[], out: string[], where: string): void {
  if (!Array.isArray(items) || items.length === 0) out.push(`${where}: ${label} is empty.`);
  else items.forEach((s, i) => blank(s) && out.push(`${where}: ${label} item ${i + 1} is empty.`));
}

function moveLabel(ply: number, san: string): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '...'} ${san}`;
}

/**
 * Pure check of one guide against the catalog's families. Problems are
 * readable sentences naming the guide, so a failing test says what to fix.
 */
export function checkGuide(guide: OpeningGuide, families: ReadonlySet<string>): string[] {
  const where = `Guide "${guide.id || '(no id)'}"`;
  const out: string[] = [];
  if (blank(guide.id)) out.push(`${where}: id is empty.`);
  if (guide.color !== 'white' && guide.color !== 'black') out.push(`${where}: color must be "white" or "black".`);
  if (blank(guide.family)) out.push(`${where}: family is empty.`);
  else if (!families.has(guide.family)) {
    const near = [...families].find((f) => f.toLowerCase() === guide.family.toLowerCase());
    out.push(`${where}: family "${guide.family}" is not in the opening catalog${near ? ` (did you mean "${near}"?)` : ''}.`);
  }
  if (blank(guide.summary)) out.push(`${where}: summary is empty.`);
  if (blank(guide.pawnStructure)) out.push(`${where}: pawnStructure is empty.`);
  checkList('goals', guide.goals, out, where);
  checkList('plans', guide.plans, out, where);
  checkList('pitfalls', guide.pitfalls, out, where);

  if (guide.mainLine.length === 0) out.push(`${where}: mainLine is empty.`);
  const chess = new Chess();
  for (const [ply, { san, why }] of guide.mainLine.entries()) {
    if (blank(why)) out.push(`${where}: move ${moveLabel(ply, san)} has no "why".`);
    try {
      chess.move(san);
    } catch {
      out.push(`${where}: move ${moveLabel(ply, san)} is illegal in its position; the line is not checked further.`);
      break;
    }
  }

  const line = guide.mainLine.map((m) => m.san);
  const prefixOk = guide.startSan.length <= line.length && guide.startSan.every((san, i) => san === line[i]);
  if (!prefixOk) out.push(`${where}: startSan (${guide.startSan.join(' ')}) is not the start of the main line.`);
  return out;
}

export function checkGuides(guides: readonly OpeningGuide[], families: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const guide of guides) {
    if (seen.has(guide.id)) out.push(`Guide "${guide.id}": id is used by more than one guide.`);
    seen.add(guide.id);
    out.push(...checkGuide(guide, families));
  }
  return out;
}

/** Checks guides against the bundled opening catalog. Empty result = valid. */
export async function validateGuides(
  guides: readonly OpeningGuide[],
  loadFamilies: () => Promise<ReadonlySet<string>> = loadCatalogFamilies,
): Promise<string[]> {
  return checkGuides(guides, await loadFamilies());
}
