import { Chess } from 'chess.js';
import { GUIDES } from './index';

describe('bundled guides', () => {
  it.each(GUIDES.map((g) => [g.id, g] as const))('%s: legal main line that starts with startSan', (_id, g) => {
    const chess = new Chess();
    for (const m of g.mainLine) expect(() => chess.move(m.san), `${g.id}: ${m.san}`).not.toThrow();
    expect(g.mainLine.slice(0, g.startSan.length).map((m) => m.san)).toEqual(g.startSan);
    expect(g.summary.length).toBeGreaterThan(40);
    for (const m of g.mainLine) expect(m.why.length, `${g.id}: why for ${m.san}`).toBeGreaterThan(10);
  });

  it('has unique ids', () => {
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
  });
});
