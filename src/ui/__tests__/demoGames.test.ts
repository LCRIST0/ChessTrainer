import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WINDOW_CAP } from '@/core/constants';
import { GAME_FIXTURES } from '../mocks/fixtures';
import { DEMO_GAMES } from '../mocks/demoGames';
import { generateDemoGames, renderDemoGamesModule } from '../mocks/generateDemoGames';
import { DEMO_FIXTURES, createMockServices } from '../mocks/mockServices';

describe('demo games', () => {
  // Writes the checked-in data; skipped in normal runs because it takes seconds.
  it.runIf(process.env.REGEN_DEMO)('regenerates demoGames.ts', () => {
    const target = resolve(process.cwd(), 'src/ui/mocks/demoGames.ts');
    writeFileSync(target, renderDemoGamesModule(generateDemoGames()));
  }, 120_000);

  it('add volume without clashing with the hand-written fixtures', () => {
    expect(DEMO_FIXTURES).toHaveLength(GAME_FIXTURES.length + DEMO_GAMES.length);
    const ids = DEMO_FIXTURES.map((f) => `${f.site}:${f.siteGameId}`);
    expect(new Set(ids).size).toBe(ids.length);
    const handNames = new Set(GAME_FIXTURES.map((f) => f.opponentName));
    expect(DEMO_GAMES.filter((g) => handNames.has(g.opponentName))).toEqual([]);
    // The hand-written games stay the newest, the oldest and the only correspondence game.
    expect(Math.min(...DEMO_GAMES.map((g) => g.daysAgo))).toBeGreaterThan(1);
    expect(Math.max(...DEMO_GAMES.map((g) => g.daysAgo))).toBeLessThan(150);
    expect(DEMO_GAMES.some((g) => g.timeClass === 'correspondence')).toBe(false);
  });

  it('give the demo a full, eligible, analyzed window', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    const window = await services.repo.getAnalyzedWindow();
    const inWindow = DEMO_FIXTURES.filter((f) => f.daysAgo <= 90).length;
    expect(inWindow).toBeLessThanOrEqual(WINDOW_CAP);
    expect(window).toHaveLength(inWindow);
    // Only the two hand-written "none" games wait for analysis.
    expect(services.queue.progress().pending).toBe(2);
    const stats = await services.stats.getDashboard({ range: 'last90' });
    expect(stats.lowConfidence).toBe(false);
    expect(stats.phases.every((p) => p.accuracy !== undefined && p.moves > 0)).toBe(true);
  });
});
