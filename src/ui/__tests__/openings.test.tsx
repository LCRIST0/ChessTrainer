import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { DetectedLine } from '@/core/contracts';
import { resetLogging } from '@/log';
import { createMockServices, type MockServices } from '../mocks/mockServices';
import { START_FEN, epdOf, playTyped } from '../lib/openings';
import { renderApp } from '../test-utils';

const location = () => screen.getByTestId('location').textContent;

function make(over = {}): MockServices {
  return createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, ...over });
}

async function open(services: MockServices) {
  renderApp(services, '/openings');
  await screen.findByRole('heading', { level: 1, name: 'Openings' });
}

/** A detected Caro-Kann line where the user's usual 4th move is dubious. */
function caroLine(): DetectedLine {
  const san = ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'];
  let fen = START_FEN;
  const edges = san.map((s, i) => {
    const played = playTyped(fen, s)!;
    const side = i % 2 === 1 ? ('user' as const) : ('opponent' as const);
    const edge = {
      fromEpd: epdOf(fen),
      fromFen: fen,
      toEpd: epdOf(played.fen),
      san: played.san,
      uci: played.uci,
      ply: i + 1,
      side,
      origin: 'games' as const,
      ...(side === 'opponent' ? { share: 0.8 } : {}),
      ...(s === 'Bf5' ? { engineWarning: { winProbLoss: 0.08, betterSan: 'Nd7' } } : {}),
    };
    fen = played.fen;
    return edge;
  });
  return {
    color: 'black',
    family: 'Caro-Kann Defense',
    name: 'Caro-Kann Defense: Classical Variation',
    eco: 'B18',
    games: 12,
    results: { games: 12, wins: 5, draws: 1, losses: 6, score: 5.5 / 12 },
    edges,
  };
}

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('OpeningsScreen', () => {
  it('shows my repertoires, your lines per color, grouped suggestions and search', async () => {
    const services = make();
    await open(services);
    const mine = screen.getByRole('region', { name: 'My repertoires' });
    expect(await within(mine).findByRole('link', { name: 'Caro-Kann Defense: Advance Variation' })).toBeInTheDocument();
    expect(within(mine).getAllByText(/\d+ cards/)).toHaveLength(3);
    expect(within(mine).getAllByText(/\d+ due/)).toHaveLength(3);

    const lines = screen.getByRole('region', { name: 'Your lines' });
    expect(await within(lines).findByRole('region', { name: 'As White' })).toBeInTheDocument();
    expect(within(lines).getByRole('region', { name: 'As Black' })).toBeInTheDocument();
    expect(within(lines).getAllByText(/\d+ games · score \d+%/).length).toBeGreaterThan(1);

    const suggestions = screen.getByRole('region', { name: 'Suggestions' });
    for (const group of ['Your most played', 'Needs work', 'Starter picks']) {
      expect(await within(suggestions).findByRole('region', { name: group })).toBeInTheDocument();
    }
    const starters = within(suggestions).getByRole('region', { name: 'Starter picks' });
    expect(within(starters).getByText(/little to memorize/)).toBeInTheDocument();

    expect(screen.getByRole('region', { name: 'Search any opening' })).toBeInTheDocument();
  });

  it('shows the engine warning on a detected line in plain words', async () => {
    const services = make({ seedRepertoires: false });
    vi.spyOn(services.discovery, 'detectFromGames').mockImplementation(async (color) => (color === 'black' ? [caroLine()] : []));
    await open(services);
    const black = await screen.findByRole('region', { name: 'As Black' });
    expect(within(black).getByText('You usually play 4...Bf5?! here; the engine prefers 4...Nd7 (−8%)')).toBeInTheDocument();
    expect(within(black).getByText('1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5')).toBeInTheDocument();
    expect(within(black).getByText(/12 games · score 46%/)).toBeInTheDocument();
    expect(within(black).getByText(/Training this line replaces the flagged move with the engine’s better move/)).toBeInTheDocument();
    expect(within(black).getByRole('button', { name: /^Train this line \(fixes 1 move\): Caro-Kann/ })).toHaveTextContent('Train this line (fixes 1 move)');
    expect(within(screen.getByRole('region', { name: 'As White' })).getByText(/Not enough games as White/)).toBeInTheDocument();
  });

  it('turns a detected line into a repertoire and opens it', async () => {
    const services = make({ seedRepertoires: false });
    vi.spyOn(services.discovery, 'detectFromGames').mockImplementation(async (color) => (color === 'black' ? [caroLine()] : []));
    const create = vi.spyOn(services.builder, 'createFromDetected');
    await open(services);
    fireEvent.click(await screen.findByRole('button', { name: /^Train this line \(fixes 1 move\): Caro-Kann/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Caro-Kann Defense: Classical Variation' })).toBeInTheDocument();
    // It opens on Learn, which says what was fixed.
    expect(screen.getByRole('tab', { name: 'Learn' })).toHaveAttribute('aria-selected', 'true');
    const changes = await screen.findByRole('region', { name: 'What changed from your games' });
    expect(changes).toHaveTextContent('You usually played 4…Bf5 here (−8% per the engine); this repertoire uses 4…Nd7.');
    expect(create).toHaveBeenCalledWith(caroLine());
    expect(location()).toMatch(/^\/openings\/rep\d+$/);
    const [logged] = await services.logs.query({ text: 'ui.repertoire_created' });
    expect(logged?.data).toMatchObject({ source: 'detected', color: 'black' });
  });

  it('searches the catalog after a pause and adds the opening for the chosen color', async () => {
    const services = make({ seedRepertoires: false });
    const search = vi.spyOn(services.catalog, 'search');
    const create = vi.spyOn(services.builder, 'createFromOpening');
    await open(services);
    const box = screen.getByLabelText('Opening name or ECO code');
    fireEvent.change(box, { target: { value: 'c' } });
    fireEvent.change(box, { target: { value: 'ca' } });
    fireEvent.change(box, { target: { value: 'caro' } });
    const results = await screen.findByRole('list', { name: 'Search results' });
    // Debounced: only the final text was searched.
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('caro', 20);
    const first = within(results).getAllByRole('listitem')[0]!;
    expect(first).toHaveTextContent('B10');
    expect(first).toHaveTextContent('Caro-Kann Defense');
    expect(first).toHaveTextContent('1. e4 c6');
    // Defaults to the side that plays the opening's last move.
    const color = within(first).getByLabelText('Play Caro-Kann Defense as');
    expect(color).toHaveValue('black');
    fireEvent.change(color, { target: { value: 'white' } });
    fireEvent.click(within(first).getByRole('button', { name: 'Add Caro-Kann Defense' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Caro-Kann Defense' })).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith({ name: 'Caro-Kann Defense', color: 'white', startSan: ['e4', 'c6'], source: 'catalog' });
    const [logged] = await services.logs.query({ text: 'ui.repertoire_created' });
    expect(logged?.data).toMatchObject({ source: 'catalog', color: 'white' });
  });

  it('says so when no opening matches', async () => {
    await open(make({ seedRepertoires: false }));
    fireEvent.change(screen.getByLabelText('Opening name or ECO code'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No opening matches “zzz”.')).toBeInTheDocument();
  });

  it('adds a suggestion', async () => {
    const services = make({ seedRepertoires: false });
    const create = vi.spyOn(services.builder, 'createFromOpening');
    await open(services);
    fireEvent.click(await screen.findByRole('button', { name: 'Add Caro-Kann Defense as Black' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Caro-Kann Defense' })).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ color: 'black', source: 'catalog', startSan: ['e4', 'c6'] }));
  });

  it('deletes a repertoire only after the inline confirm', async () => {
    const services = make();
    const remove = vi.spyOn(services.repertoires, 'deleteRepertoire');
    await open(services);
    const mine = screen.getByRole('region', { name: 'My repertoires' });
    const del = await within(mine).findByRole('button', { name: 'Delete Caro-Kann Defense: Advance Variation' });
    fireEvent.click(del);
    const confirm = within(mine).getByRole('group', { name: /^Delete “Caro-Kann Defense: Advance Variation” and its \d+ cards\?$/ });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(within(mine).getByRole('button', { name: 'Delete Caro-Kann Defense: Advance Variation' }));
    fireEvent.click(within(mine).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(within(mine).queryByRole('link', { name: 'Caro-Kann Defense: Advance Variation' })).not.toBeInTheDocument());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(within(mine).getAllByRole('listitem')).toHaveLength(2);
  });
});
