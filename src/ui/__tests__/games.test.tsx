import { fireEvent, screen, within } from '@testing-library/react';
import { createMockServices } from '../mocks/mockServices';
import { GAME_FIXTURES } from '../mocks/fixtures';
import { renderApp } from '../test-utils';

const rows = () => screen.getAllByRole('row').slice(1); // drop header row

async function openGames() {
  const services = createMockServices({ plyDelayMs: 60_000 });
  renderApp(services, '/games');
  await screen.findByRole('heading', { name: 'Games' });
  return services;
}

describe('GamesScreen', () => {
  it('lists every game newest first with counts', async () => {
    await openGames();
    expect(rows()).toHaveLength(GAME_FIXTURES.length);
    const summary = `Showing ${GAME_FIXTURES.length} of ${GAME_FIXTURES.length} games`;
    expect(screen.getByText(new RegExp(summary))).toBeInTheDocument();
    const inWindow = GAME_FIXTURES.filter((f) => f.daysAgo <= 90).length;
    expect(screen.getByText(new RegExp(`${inWindow} in the analyzed window`))).toBeInTheDocument();
    // Newest fixture (1 day ago) first, oldest (150 days) last.
    expect(within(rows()[0]!).getByRole('link')).toHaveTextContent('pawnstorm_91');
    expect(within(rows().at(-1)!).getByRole('link')).toHaveTextContent('speedy_sam');
  });

  it('shows accuracy and analysis status', async () => {
    await openGames();
    const queued = rows().find((r) => within(r).queryByText('SlowAndSteady'))!;
    expect(within(queued).getByText('Queued')).toBeInTheDocument();
    const outside = rows().find((r) => within(r).queryByText('speedy_sam'))!;
    expect(within(outside).getByText(/^Skipped: older than 90 days/)).toBeInTheDocument();
    const analyzed = rows().find((r) => within(r).queryByText('pawnstorm_91'))!;
    expect(within(analyzed).getByText('Analyzed')).toBeInTheDocument();
    expect(within(analyzed).getByText(/^\d+\.\d$/)).toBeInTheDocument();
  });

  it('filters by site, time class and result', async () => {
    await openGames();
    const count = (pred: (f: (typeof GAME_FIXTURES)[number]) => boolean) => GAME_FIXTURES.filter(pred).length;

    fireEvent.change(screen.getByLabelText('Site'), { target: { value: 'chesscom' } });
    expect(rows()).toHaveLength(count((f) => f.site === 'chesscom'));

    fireEvent.change(screen.getByLabelText('Time class'), { target: { value: 'blitz' } });
    expect(rows()).toHaveLength(count((f) => f.site === 'chesscom' && f.timeClass === 'blitz'));

    fireEvent.change(screen.getByLabelText('Site'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: 'win' } });
    expect(rows()).toHaveLength(count((f) => f.timeClass === 'blitz' && f.result === 'win'));

    fireEvent.change(screen.getByLabelText('Time class'), { target: { value: 'correspondence' } });
    expect(screen.getByText('No games match these filters.')).toBeInTheDocument();
  });

  it('opens the review when a row is clicked', async () => {
    await openGames();
    const row = rows().find((r) => within(r).queryByText('Morphyesque'))!;
    fireEvent.click(within(row).getByText('Rapid'));
    expect(await screen.findByRole('heading', { name: /vs Morphyesque/ })).toBeInTheDocument();
  });

  it('shows an empty state that links to Connect', async () => {
    renderApp(createMockServices({ fixtures: [] }), '/games');
    expect(await screen.findByRole('heading', { name: 'No games yet' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Connect your Lichess/ }));
    expect(await screen.findByRole('heading', { name: 'Connect your accounts' })).toBeInTheDocument();
  });
});
