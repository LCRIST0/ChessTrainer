import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DAY_MS } from '@/core/constants';
import type { DashboardStats, OpeningFamilyStat, ResultCounts, StatsFilter } from '@/core/contracts';
import type { Color } from '@/core/types';
import { resetLogging } from '@/log';
import { createMockServices, type MockServices } from '../mocks/mockServices';
import { renderApp } from '../test-utils';

const NOW = Date.UTC(2026, 11, 7, 12);

function rc(wins: number, draws: number, losses: number): ResultCounts {
  const games = wins + draws + losses;
  return { games, wins, draws, losses, score: games ? (wins + draws / 2) / games : 0 };
}

function family(name: string, color: Color, r: ResultCounts, variations: [string, ResultCounts][] = [[name, r]]): OpeningFamilyStat {
  return {
    family: name,
    color,
    results: r,
    lowConfidence: r.games < 3,
    variations: variations.map(([n, v]) => ({ name: n, results: v, lowConfidence: v.games < 3 })),
  };
}

/** Hand-made numbers so every assertion can be checked by eye. */
function fixedStats(filter: StatsFilter, over: Partial<DashboardStats> = {}): DashboardStats {
  return {
    filter,
    from: filter.range === 'last90' ? NOW - 90 * DAY_MS : undefined,
    to: NOW,
    games: 24,
    analyzedGames: 40,
    lowConfidence: false,
    byColor: { white: rc(8, 1, 4), black: rc(4, 2, 5) },
    openings: [
      family('Sicilian Defense', 'black', rc(1, 1, 4), [
        ['Sicilian Defense: Najdorf Variation', rc(1, 0, 3)],
        ['Sicilian Defense: Alapin Variation', rc(0, 1, 1)],
      ]),
      family('Italian Game', 'white', rc(4, 0, 1)),
      family("Queen's Gambit Declined", 'black', rc(3, 1, 0)),
      family('Ruy Lopez', 'white', rc(2, 0, 1)),
      family('Caro-Kann Defense', 'white', rc(1, 0, 1)),
      family('French Defense', 'white', rc(1, 0, 0)),
      family('Scandinavian Defense', 'white', rc(0, 1, 0)),
      family('Vienna Game', 'white', rc(0, 0, 1)),
      family('Unknown', 'black', rc(0, 0, 1)),
    ],
    phases: [
      { phase: 'opening', accuracy: 84.26, moves: 312, firstMistakeShare: 0.25 },
      { phase: 'middlegame', accuracy: 77.04, moves: 540, firstMistakeShare: 0.5 },
      { phase: 'endgame', accuracy: undefined, moves: 0, firstMistakeShare: 0 },
    ],
    averageTheoryPly: 9.4,
    ...over,
  };
}

const location = () => screen.getByTestId('location').textContent;
const panel = (name: string) => screen.getByRole('region', { name });

function stubbed(over: Partial<DashboardStats> = {}) {
  const services = createMockServices({ plyDelayMs: 60_000, now: NOW });
  const getDashboard = vi.fn(async (filter: StatsFilter) => fixedStats(filter, over));
  services.stats = { getDashboard };
  return { services, getDashboard };
}

async function open(services: MockServices, path = '/dashboard') {
  renderApp(services, path);
  return screen.findByRole('heading', { level: 1, name: 'Dashboard' });
}

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('DashboardScreen', () => {
  it('comes first in the header nav', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    renderApp(services);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Dashboard', 'Train', 'Openings', 'Games', 'Connect', 'Log']);
    fireEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(location()).toBe('/dashboard');
  });

  it('states the 90-day default in the header and on every panel', async () => {
    const { services, getDashboard } = stubbed();
    await open(services);
    expect(getDashboard).toHaveBeenCalledWith({ range: 'last90' });
    const scope = screen.getByTestId('dashboard-scope');
    expect(scope).toHaveTextContent(/^Last 90 days · 24 games · .+ – .+2026 · 40 analyzed$/);
    expect(screen.getByText(/Eligible games only/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 90 days' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Results by color', 'Most played openings', 'Openings by result']) {
      expect(within(panel(name)).getByText('Last 90 days · 24 games')).toBeInTheDocument();
    }
    expect(within(panel('Accuracy by phase')).getByText('Last 90 days · 40 analyzed games')).toBeInTheDocument();
  });

  it('shows real numbers from the demo services', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    await open(services);
    expect(await screen.findByTestId('dashboard-scope')).toHaveTextContent(/^Last 90 days · \d+ games/);
    expect(screen.queryByText(/patterns are not reliable yet/)).not.toBeInTheDocument();
  });

  it('syncs the filters with the URL and the query, and logs each change', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    const spy = vi.spyOn(services.stats, 'getDashboard');
    await open(services);
    await screen.findByTestId('dashboard-scope');

    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    await waitFor(() => expect(location()).toBe('/dashboard?range=all'));
    await waitFor(() => expect(screen.getByTestId('dashboard-scope')).toHaveTextContent(/^All time · \d+ games/));
    expect(spy).toHaveBeenLastCalledWith({ range: 'all' });

    fireEvent.change(screen.getByLabelText('Site'), { target: { value: 'chesscom' } });
    await waitFor(() => expect(location()).toBe('/dashboard?range=all&site=chesscom'));
    fireEvent.change(screen.getByLabelText('Time control'), { target: { value: 'rapid' } });
    await waitFor(() => expect(location()).toBe('/dashboard?range=all&site=chesscom&tc=rapid'));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ range: 'all', site: 'chesscom', timeClass: 'rapid' }));
    await waitFor(() => expect(screen.getByTestId('dashboard-scope')).toHaveTextContent('Chess.com · Rapid'));

    fireEvent.click(screen.getByRole('button', { name: 'Last 90 days' }));
    await waitFor(() => expect(location()).toBe('/dashboard?site=chesscom&tc=rapid'));

    const logged = await services.logs.query({ scopes: ['ui'], text: 'ui.dashboard_filter' });
    expect(logged.map((e) => e.data).reverse()).toEqual([
      { range: 'all', site: 'all', timeClass: 'all' },
      { range: 'all', site: 'chesscom', timeClass: 'all' },
      { range: 'all', site: 'chesscom', timeClass: 'rapid' },
      { range: 'last90', site: 'chesscom', timeClass: 'rapid' },
    ]);
    expect(logged.every((e) => e.level === 'info')).toBe(true);
  });

  it('reads the filters from a deep link', async () => {
    const { services, getDashboard } = stubbed();
    await open(services, '/dashboard?range=all&site=lichess&tc=blitz&tc=nonsense');
    expect(getDashboard).toHaveBeenCalledWith({ range: 'all', site: 'lichess', timeClass: 'blitz' });
    expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Site')).toHaveValue('lichess');
    expect(screen.getByLabelText('Time control')).toHaveValue('blitz');
    // No date span for all time.
    expect(screen.getByTestId('dashboard-scope')).toHaveTextContent(/^All time · 24 games · Lichess · Blitz · 40 analyzed$/);
  });

  it('shows results by color with sample sizes and text labels', async () => {
    const { services } = stubbed();
    await open(services);
    const white = screen.getByTestId('color-white');
    expect(white).toHaveTextContent('Score 65% · 13 games');
    expect(within(white).getByText('Wins').parentElement).toHaveTextContent('Wins 8');
    expect(white).toHaveTextContent('Draws 1');
    expect(white).toHaveTextContent('Losses 4');
    const black = screen.getByTestId('color-black');
    expect(black).toHaveTextContent('Score 45% · 11 games');
    expect(black).toHaveTextContent('Wins 4');
    // The bar shows letters, not color alone.
    expect(white.querySelector('.result-bar')).toHaveTextContent('WDL');
  });

  it('lists the top five families per color by games played', async () => {
    const { services } = stubbed();
    await open(services);
    const fav = panel('Most played openings');
    const white = within(fav).getByRole('list', { name: 'As White' });
    const items = within(white).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.favorite-name')?.textContent)).toEqual([
      'Italian Game',
      'Ruy Lopez',
      'Caro-Kann Defense',
      'French Defense',
      'Scandinavian Defense',
    ]);
    expect(items[0]).toHaveTextContent('5 games');
    expect(items[3]).toHaveTextContent('1 game');
    const black = within(fav).getByRole('list', { name: 'As Black' });
    expect(within(black).getAllByRole('listitem')).toHaveLength(3);
  });

  it('sorts the openings table and expands variations', async () => {
    const { services } = stubbed();
    await open(services);
    const table = within(panel('Openings by result')).getByRole('table');
    const familyOrder = () =>
      Array.from(table.querySelectorAll('.family-row .expand-button')).map((b) => b.textContent?.slice(1));

    // Default: most played first.
    expect(familyOrder().slice(0, 3)).toEqual(['Sicilian Defense', 'Italian Game', "Queen's Gambit Declined"]);
    expect(familyOrder()).toHaveLength(9);
    const gamesHeader = within(table).getByRole('columnheader', { name: /Games/ });
    expect(gamesHeader).toHaveAttribute('aria-sort', 'descending');

    const scoreHeader = within(table).getByRole('columnheader', { name: /Score/ });
    fireEvent.click(within(scoreHeader).getByRole('button'));
    expect(scoreHeader).toHaveAttribute('aria-sort', 'descending');
    expect(gamesHeader).not.toHaveAttribute('aria-sort');
    // French 1-0-0 (100%), then QGD 87.5%, Italian 80%.
    expect(familyOrder().slice(0, 3)).toEqual(['French Defense', "Queen's Gambit Declined", 'Italian Game']);
    fireEvent.click(within(scoreHeader).getByRole('button'));
    expect(scoreHeader).toHaveAttribute('aria-sort', 'ascending');
    // Ties at 0% break by games played, then by name.
    expect(familyOrder().slice(0, 3)).toEqual(['Unknown', 'Vienna Game', 'Sicilian Defense']);

    // Drill-down.
    const sicilian = within(table).getByRole('button', { name: /Sicilian Defense/ });
    expect(sicilian).toHaveAttribute('aria-expanded', 'false');
    const variations = document.getElementById(sicilian.getAttribute('aria-controls')!)!;
    expect(variations).not.toBeVisible();
    fireEvent.click(sicilian);
    expect(sicilian).toHaveAttribute('aria-expanded', 'true');
    expect(variations).toBeVisible();
    const najdorf = within(variations).getByRole('rowheader', { name: /Najdorf Variation/ }).closest('tr')!;
    expect(najdorf).toHaveTextContent('25% · 4 games');
    // Clicking anywhere on the row toggles too.
    fireEvent.click(sicilian.closest('tr')!.querySelector('td')!);
    expect(sicilian).toHaveAttribute('aria-expanded', 'false');
  });

  it('greys low-confidence rows with a "few games" marker', async () => {
    const { services } = stubbed();
    await open(services);
    const table = within(panel('Openings by result')).getByRole('table');
    const vienna = within(table).getByRole('button', { name: 'Vienna Game' }).closest('tr')!;
    expect(vienna).toHaveClass('low-confidence');
    const marker = within(vienna).getByText('few games');
    expect(marker).toHaveAttribute('title', expect.stringMatching(/Fewer than 3 games/));
    const italian = within(table).getByRole('button', { name: /Italian Game/ }).closest('tr')!;
    expect(italian).not.toHaveClass('low-confidence');
    expect(within(italian).queryByText('few games')).not.toBeInTheDocument();
    expect(within(panel('Openings by result')).getByText(/fewer than 3 games, too few/)).toBeInTheDocument();
    // Score with its sample size.
    expect(italian).toHaveTextContent('80% · 5 games');
  });

  it('shows the low-confidence banner only below 30 analyzed games', async () => {
    const { services } = stubbed({ lowConfidence: true, analyzedGames: 12 });
    await open(services);
    expect(screen.getByRole('note')).toHaveTextContent(
      'Fewer than 30 analyzed games: patterns are not reliable yet. 12 analyzed games so far in this selection.',
    );
  });

  it('has no banner when there is enough data', async () => {
    const { services } = stubbed();
    await open(services);
    expect(screen.queryByText(/patterns are not reliable yet/)).not.toBeInTheDocument();
  });

  it('shows accuracy by phase, first mistakes, theory depth and a missing phase', async () => {
    const { services } = stubbed();
    await open(services);
    const phases = panel('Accuracy by phase');
    const opening = within(phases).getByTestId('phase-opening');
    expect(opening).toHaveTextContent('84.3% · 312 moves');
    expect(opening).toHaveTextContent('First mistake happened here: 25% · 40 games');
    expect(within(phases).getByTestId('phase-middlegame')).toHaveTextContent('77.0% · 540 moves');
    const endgame = within(phases).getByTestId('phase-endgame');
    expect(endgame).toHaveTextContent('No analyzed moves in this phase yet.');
    expect(endgame).toHaveTextContent('First mistake happened here: 0% · 40 games');
    // Ply 9.4 → last book ply 9 → first move out of book is ply 10, move 5.
    expect(within(phases).getByTestId('theory-depth')).toHaveTextContent('You leave theory around move 5 · average of 40 analyzed games');
    expect(within(phases).getByText('Opening accuracy excludes known-theory moves.')).toBeInTheDocument();
  });

  it('says when theory depth is unknown', async () => {
    const { services } = stubbed({ averageTheoryPly: undefined });
    await open(services);
    expect(screen.getByTestId('theory-depth')).toHaveTextContent('Not enough data on known theory yet.');
  });

  it('shows an empty state that links to Connect', async () => {
    renderApp(createMockServices({ fixtures: [] }), '/dashboard');
    expect(await screen.findByRole('heading', { name: 'No games yet' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Connect your Lichess/ }));
    expect(await screen.findByRole('heading', { name: 'Connect your accounts' })).toBeInTheDocument();
  });

  it('offers all time when the 90-day selection is empty', async () => {
    const { services } = stubbed({ games: 0, analyzedGames: 0, openings: [] });
    await open(services, '/dashboard?site=lichess');
    expect(screen.getByRole('heading', { name: 'No games in this selection' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all time' }));
    await waitFor(() => expect(location()).toBe('/dashboard?range=all&site=lichess'));
  });

  it('shows an error state, logs it and retries', async () => {
    const services = createMockServices({ plyDelayMs: 60_000, now: NOW });
    const getDashboard = vi
      .fn<(f: StatsFilter) => Promise<DashboardStats>>()
      .mockRejectedValueOnce(new Error('IndexedDB is unavailable'))
      .mockImplementation(async (f) => fixedStats(f));
    services.stats = { getDashboard };
    renderApp(services, '/dashboard');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load your statistics');
    expect(alert).toHaveTextContent('IndexedDB is unavailable');
    const errors = await services.logs.query({ levels: ['error'], text: 'ui.dashboard_failed' });
    expect(errors).toHaveLength(1);
    expect(errors[0]!.error?.message).toBe('IndexedDB is unavailable');

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(getDashboard).toHaveBeenCalledTimes(2);
  });

  it('reloads when a game finishes analysis', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    const spy = vi.spyOn(services.stats, 'getDashboard');
    await open(services);
    const scope = await screen.findByTestId('dashboard-scope');
    const analyzed = () => Number(/(\d+) analyzed$/.exec(scope.textContent ?? '')?.[1]);
    const before = analyzed();
    const calls = spy.mock.calls.length;
    act(() => services.completeAnalysis('chesscom:98765005'));
    await waitFor(() => expect(analyzed()).toBe(before + 1));
    expect(spy.mock.calls.length).toBe(calls + 1);
  });
});
