import { vi } from 'vitest';
import type { AnalysisQueue, GameRepository, GameSource } from '@/core/contracts';
import type { Game, GameAnalysis } from '@/core/types';
import { createAppServices, type AppDeps, type SiteSyncArgs } from './appServices';

function game(id: string): Game {
  return {
    id,
    site: 'lichess',
    siteGameId: id,
    url: `https://lichess.org/${id}`,
    username: 'lucas',
    playedAt: 1,
    timeClass: 'blitz',
    timeControl: '180+2',
    rated: true,
    playerColor: 'white',
    result: 'win',
    opponentName: 'x',
    pgn: '',
    sanMoves: ['e4'],
  };
}

function setup(overrides: Partial<AppDeps> = {}) {
  const analyses = new Map<string, GameAnalysis>([
    ['g1', { gameId: 'g1', engine: 'e', analyzedAt: 1, moves: [], summary: {} as GameAnalysis['summary'] }],
    ['g2', { gameId: 'g2', engine: 'e', analyzedAt: 1, summary: {} as GameAnalysis['summary'] }], // pruned
  ]);
  const repo = {
    getAnalyzedWindow: vi.fn(async () => [game('g3'), game('g2'), game('g1')]),
    getAnalysis: vi.fn(async (id: string) => analyses.get(id)),
    pruneOutsideWindow: vi.fn(async () => 0),
  } as unknown as GameRepository;
  const queue = { enqueue: vi.fn(async () => {}), start: vi.fn(), retainOnly: vi.fn(async () => 0) } as unknown as AnalysisQueue;
  const lichess = { site: 'lichess' } as GameSource;
  const chesscom = { site: 'chesscom' } as GameSource;
  const syncSite = vi.fn(async ({ source }: SiteSyncArgs) => ({ site: source.site, newGames: 2 }));
  const logs = {} as AppDeps['logs'];
  const stats = {} as AppDeps['stats'];
  const trainer = {} as Pick<AppDeps, 'catalog' | 'explorer' | 'repertoires' | 'discovery' | 'builder' | 'training' | 'guides' | 'judge' | 'practice'>;
  const deps: AppDeps = { repo, queue, logs, stats, ...trainer, sources: { lichess, chesscom }, syncSite, now: () => 1000, ...overrides };
  return { deps, repo, queue, syncSite, services: createAppServices(deps).services };
}

describe('createAppServices.sync', () => {
  it('syncs only sites with a username and enqueues games without per-move evals, newest first', async () => {
    const { services, syncSite, queue, repo } = setup();
    const result = await services.sync({ lichess: '  lucas ', chesscom: '' });

    expect(syncSite).toHaveBeenCalledTimes(1);
    expect(syncSite.mock.calls[0]![0].username).toBe('lucas');
    expect(result).toEqual({ newGames: 2, errors: [] });
    expect(repo.pruneOutsideWindow).toHaveBeenCalledWith(1000);
    expect(queue.retainOnly).toHaveBeenCalledWith(['g3', 'g2', 'g1']);
    expect(queue.enqueue).toHaveBeenCalledWith(['g3', 'g2']);
    expect(queue.start).toHaveBeenCalled();
  });

  it('reports a failing site without blocking the other', async () => {
    const syncSite = vi.fn(async ({ source }: SiteSyncArgs) => {
      if (source.site === 'chesscom') throw new Error('CORS blocked');
      return { site: source.site, newGames: 5 };
    });
    const { services } = setup({ syncSite });
    const progress = vi.fn();
    const result = await services.sync({ lichess: 'a', chesscom: 'b' }, progress);

    expect(result.newGames).toBe(5);
    expect(result.errors).toEqual([{ site: 'chesscom', message: 'CORS blocked' }]);
    expect(progress).toHaveBeenCalledWith({ site: 'chesscom', imported: 0, done: true, error: 'CORS blocked' });
  });

  it('does not start the queue when nothing needs analysis', async () => {
    const { deps } = setup();
    (deps.repo.getAnalyzedWindow as ReturnType<typeof vi.fn>).mockResolvedValue([game('g1')]);
    const services = createAppServices(deps).services;
    await services.sync({ lichess: 'a' });
    expect(deps.queue.enqueue).not.toHaveBeenCalled();
    expect(deps.queue.start).not.toHaveBeenCalled();
  });
});

describe('createAppServices.resumeQueue', () => {
  it('drops queued games outside the window before starting', async () => {
    const { deps } = setup();
    const { resumeQueue } = createAppServices(deps);
    await resumeQueue();
    expect(deps.queue.retainOnly).toHaveBeenCalledWith(['g3', 'g2', 'g1']);
    expect(deps.queue.start).toHaveBeenCalled();
  });
});
