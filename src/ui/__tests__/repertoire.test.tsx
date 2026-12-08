import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { resetLogging } from '@/log';
import { createMockServices, type MockServices } from '../mocks/mockServices';
import { defaultTimeClass, ratingFor } from '../lib/openings';
import { renderApp } from '../test-utils';

function make(over = {}): MockServices {
  return createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, ...over });
}

/** Opens the Edit tab, where the tree editor lives. */
async function openRep(services: MockServices, id: string) {
  renderApp(services, `/openings/${id}?tab=edit`);
  await screen.findByRole('region', { name: 'Moves' });
}

const positionHeading = () => screen.getByRole('region', { name: /^(After|Start)/ }).querySelector('h2')!.textContent;
const tree = () => within(screen.getByLabelText('Move tree'));

async function seededId(services: MockServices, name: RegExp) {
  await services.trainerReady;
  const reps = await services.repertoires.listRepertoires();
  return reps.find((r) => name.test(r.name))!.id;
}

/** A fresh Caro-Kann (1. e4 c6) repertoire for Black, no seed data. */
async function freshCaro(over = {}) {
  const services = make({ seedRepertoires: false, ...over });
  const rep = await services.builder.createFromOpening({ name: 'My Caro', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
  return { services, id: rep.id };
}

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('RepertoireScreen: Edit tab', () => {
  it('opens at the end of the named line and selects positions from the tree', async () => {
    const services = make();
    await openRep(services, await seededId(services, /Caro-Kann/));
    expect(screen.getByRole('heading', { level: 1, name: 'Caro-Kann Defense: Advance Variation' })).toBeInTheDocument();
    expect(positionHeading()).toBe('After 3. e5');
    expect(screen.getByText('Your move here:', { exact: false })).toHaveTextContent('Your move here: Bf5.');
    expect(screen.getByRole('group', { name: 'Board: After 3. e5' })).toHaveAttribute('data-orientation', 'black');

    // User moves are marked; opponent moves carry their share.
    const bf5 = tree().getByRole('button', { name: '3… Bf5, your move' });
    expect(bf5).toHaveClass('tree-user');
    const nf3 = tree().getByRole('button', { name: /^4\. Nf3, opponent, \d+% of games$/ });
    expect(nf3).toHaveTextContent(/Nf3\d+%/);

    fireEvent.click(nf3);
    expect(positionHeading()).toBe('After 4. Nf3');
    expect(nf3).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('group', { name: 'Board: After 4. Nf3' })).toBeInTheDocument();
    expect(screen.getByText('1. e4 c6 2. d4 d5 3. e5 Bf5 4. Nf3')).toBeInTheDocument();

    fireEvent.click(tree().getByRole('button', { name: 'Start' }));
    expect(positionHeading()).toBe('Start position');
  });

  it('asks for the Lichess token before building', async () => {
    const { services, id } = await freshCaro();
    await openRep(services, id);
    const build = screen.getByRole('region', { name: 'Build lines' });
    expect(within(build).getByText(/A Lichess token is needed/)).toBeInTheDocument();
    expect(within(build).getByRole('link', { name: 'Add your token in Connect' })).toHaveAttribute('href', '/');
    expect(within(build).queryByRole('button', { name: 'Build lines' })).not.toBeInTheDocument();
  });

  it('builds with the rating for the chosen time control, shows progress and cancels', async () => {
    const { services, id } = await freshCaro({ explorerToken: 'lip_test1234', explorerDelayMs: 40 });
    const extend = vi.spyOn(services.builder, 'extend');
    const ratings = await services.repo.currentRatings();
    const tc = defaultTimeClass(ratings);
    await openRep(services, id);
    const build = screen.getByRole('region', { name: 'Build lines' });
    const rating = within(build).getByLabelText('Opponents at this rating');
    await waitFor(() => expect(rating).toHaveValue(ratingFor(ratings, tc)!.rating));
    expect(within(build).getByLabelText('Time control')).toHaveValue(tc);

    fireEvent.change(rating, { target: { value: '1800' } });
    fireEvent.click(within(build).getByRole('button', { name: 'Build lines' }));
    const status = await within(build).findByText(/of \d+ positions/);
    expect(status).toHaveTextContent(/Asking the explorer about|Choosing your move after/);
    expect(within(build).getByRole('progressbar', { name: 'Build progress' })).toBeInTheDocument();
    expect(extend).toHaveBeenCalledWith(id, expect.objectContaining({ rating: 1800, timeClass: tc }));

    fireEvent.click(within(build).getByRole('button', { name: 'Cancel' }));
    expect(await within(build).findByText('Build cancelled. Moves added before the cancel are kept.')).toBeInTheDocument();
    expect(within(build).getByRole('button', { name: 'Build lines' })).toBeInTheDocument();
    const events = (await services.logs.query({ scopes: ['ui'] })).map((e) => e.event);
    expect(events).toContain('ui.build_started');
    expect(events).toContain('ui.build_cancelled');
    const [started] = await services.logs.query({ text: 'ui.build_started' });
    expect(started?.data).toMatchObject({ repertoireId: id, rating: 1800, timeClass: tc });
  });

  it('finishes a build and shows the new moves', async () => {
    const { services, id } = await freshCaro({ explorerToken: 'lip_test1234' });
    await openRep(services, id);
    const build = screen.getByRole('region', { name: 'Build lines' });
    fireEvent.change(within(build).getByLabelText('Time control'), { target: { value: 'rapid' } });
    fireEvent.click(within(build).getByRole('button', { name: 'Build lines' }));
    expect(await within(build).findByText(/^Added \d+ moves \(\d+ explorer requests\)\.$/, {}, { timeout: 12_000 })).toBeInTheDocument();
    expect(tree().getAllByRole('button', { name: /, your move$/ }).length).toBeGreaterThan(4);
    // A full build is CPU-bound; under a parallel test run it can pass the default 5 s.
  }, 15_000);

  it('rejects an out-of-range rating', async () => {
    const { services, id } = await freshCaro({ explorerToken: 'lip_test1234' });
    const extend = vi.spyOn(services.builder, 'extend');
    await openRep(services, id);
    const build = screen.getByRole('region', { name: 'Build lines' });
    fireEvent.change(within(build).getByLabelText('Opponents at this rating'), { target: { value: '90' } });
    fireEvent.click(within(build).getByRole('button', { name: 'Build lines' }));
    expect(within(build).getByRole('alert')).toHaveTextContent('Enter a rating between 400 and 3200.');
    expect(extend).not.toHaveBeenCalled();
  });

  it('edits the tree: add a reply, set, replace and remove moves, write a note', async () => {
    const { services, id } = await freshCaro();
    await openRep(services, id);
    expect(positionHeading()).toBe('After 1… c6');

    fireEvent.change(screen.getByLabelText('Type an opponent reply (SAN)'), { target: { value: 'd4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add reply' }));
    await waitFor(() => expect(positionHeading()).toBe('After 2. d4'));

    fireEvent.change(screen.getByLabelText('Type your move (SAN)'), { target: { value: 'd5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set move' }));
    await waitFor(() => expect(positionHeading()).toBe('After 2… d5'));

    // Replacing the user's move asks first.
    fireEvent.click(tree().getByRole('button', { name: '2. d4, opponent' }));
    fireEvent.change(screen.getByLabelText('Type your move (SAN)'), { target: { value: 'g6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set move' }));
    const confirm = screen.getByRole('group', { name: 'Replace your move' });
    expect(confirm).toHaveTextContent('Replace d5 with g6? The moves after d5 are removed.');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(tree().getByRole('button', { name: '2… g6, your move' })).toBeInTheDocument());
    expect(tree().queryByRole('button', { name: /d5/ })).not.toBeInTheDocument();

    // Illegal typed moves are refused with a reason.
    fireEvent.change(screen.getByLabelText(/^Type (your move|an opponent reply)/), { target: { value: 'Ke5' } });
    fireEvent.submit(screen.getByLabelText(/^Type (your move|an opponent reply)/).closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('“Ke5” is not a legal move in this position.');

    // Note on the user's move.
    fireEvent.click(tree().getByRole('button', { name: '1… c6, your move' }));
    fireEvent.change(screen.getByLabelText('Note on 1… c6'), { target: { value: 'Prepares ...d5.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(tree().getByRole('button', { name: '1… c6, your move, has a note' })).toBeInTheDocument());

    // Removing needs a confirm and takes the subtree with it.
    fireEvent.click(tree().getByRole('button', { name: '2. d4, opponent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove 2. d4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(tree().queryByRole('button', { name: /d4/ })).not.toBeInTheDocument());
    expect(tree().queryByRole('button', { name: /g6/ })).not.toBeInTheDocument();
    expect(positionHeading()).toBe('After 1… c6');
  });

  it('adds a reply seen in a game to the repertoire', async () => {
    const services = make();
    const id = await seededId(services, /Italian/);
    const [uncovered] = await services.repertoires.listUncovered(id);
    await openRep(services, id);
    const panel = screen.getByRole('region', { name: 'Replies seen in your games' });
    expect(panel).toHaveTextContent(`1… ${uncovered!.san}`);
    expect(panel).toHaveTextContent('2 games');
    fireEvent.click(within(panel).getByRole('button', { name: `Add 1… ${uncovered!.san} to repertoire` }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Replies seen in your games' })).not.toBeInTheDocument());
    expect(positionHeading()).toBe(`After 1… ${uncovered!.san}`);
    expect(await services.repertoires.listUncovered(id)).toHaveLength(0);
  });

  it('shows not found for an unknown id', async () => {
    renderApp(make({ seedRepertoires: false }), '/openings/nope');
    expect(await screen.findByRole('heading', { name: 'Repertoire not found' })).toBeInTheDocument();
  });
});
