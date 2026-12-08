import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Game } from '@/core/types';
import { resetLogging } from '@/log';
import { createMockServices, type MockServices } from '../mocks/mockServices';
import { renderApp } from '../test-utils';

/** Italian for White: cards for 1. e4, 2. Nf3 and 3. Bc4, all new. `guides: []` drops the written guides. */
async function italian(over = {}) {
  const services = createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, seedRepertoires: false, ...over });
  const rep = await services.builder.createFromOpening({
    name: 'Italian',
    color: 'white',
    startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
    source: 'catalog',
  });
  return { services, rep };
}

async function openTrain(services: MockServices, path = '/train') {
  renderApp(services, path);
  return screen.findByRole('region', { name: /^(Italian|Caro)$/ });
}

const typeMove = (san: string) => {
  fireEvent.change(screen.getByLabelText('Or type your move (SAN)'), { target: { value: san } });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
};

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('TrainScreen', () => {
  it('shows the summary and the first card with the repertoire name and cards left', async () => {
    const { services } = await italian();
    const drill = await openTrain(services);
    const summary = screen.getByRole('region', { name: 'Your cards' });
    expect(within(summary).getByTestId('due-now')).toHaveTextContent('3');
    expect(summary).toHaveTextContent(/New today\s*3/);
    expect(within(drill).getByRole('heading', { name: 'Italian' })).toBeInTheDocument();
    expect(screen.getByTestId('cards-left')).toHaveTextContent('3 cards left');
    expect(screen.getByText('Find your first move as White.')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Training board' })).toHaveAttribute('data-orientation', 'white');
  });

  it('accepts the right move typed in SAN and moves on', async () => {
    const { services } = await italian({ guides: [] });
    const review = vi.spyOn(services.training, 'review');
    await openTrain(services);
    typeMove('e4');
    expect(await screen.findByText(/Correct: e4/)).toBeInTheDocument();
    expect(review).toHaveBeenCalledWith(expect.any(String), 'e4', { usedHint: false });
    expect(await screen.findByText('After 1... e5, find your move as White.', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByTestId('cards-left')).toHaveTextContent('2 cards left');
    const [logged] = await services.logs.query({ text: 'ui.drill_answered' });
    expect(logged?.data).toMatchObject({ correct: true, grade: 'good', usedHint: false });
  });

  it('after a correct answer with a reason, shows the reason and waits for Next', async () => {
    const { services } = await italian();
    await openTrain(services);
    typeMove('e4');
    expect(await screen.findByText(/Correct: e4/)).toBeInTheDocument();
    expect(screen.getByText('Takes the center and frees the queen and the light-squared bishop.')).toBeInTheDocument();
    const next = screen.getByRole('button', { name: 'Next' });
    await waitFor(() => expect(next).toHaveFocus());
    fireEvent.click(next);
    expect(await screen.findByText('After 1... e5, find your move as White.')).toBeInTheDocument();
  });

  it('shows a playable move in amber with the repertoire move, its reason and the engine verdict', async () => {
    const { services } = await italian();
    await openTrain(services);
    typeMove('d4');
    const box = (await screen.findByText(/^Playable — your repertoire plays/)).parentElement!;
    expect(box).toHaveClass('feedback-playable');
    expect(box).toHaveTextContent('Playable — your repertoire plays 1.e4.');
    expect(box).toHaveTextContent('Not counted as a mistake');
    expect(box).toHaveTextContent('Takes the center and frees the queen');
    expect(box.querySelector('.verdict-line')).toHaveTextContent(/Engine check: 1\.d4 [+−]\d\.\d, loses \d+% · best 1\.e4 [+−]\d\.\d/);
    expect(screen.queryByText(/Not this time/)).not.toBeInTheDocument();
    expect(await screen.findByText('From the opening book')).toHaveClass('origin-tag');
    const [logged] = await services.logs.query({ text: 'ui.drill_answered' });
    expect(logged?.data).toMatchObject({ correct: false, playable: true, grade: 'hard' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('After 1... e5, find your move as White.')).toBeInTheDocument();
  });

  it('shows the expected move, the verdict and the reason after a wrong move, then waits for Next', async () => {
    const { services } = await italian();
    await openTrain(services);
    typeMove('a3');
    const feedback = await screen.findByText(/Not this time/);
    expect(feedback).toHaveTextContent('Not this time. You played a3; your repertoire move is e4.');
    expect(screen.getByText(/^Engine check:/).parentElement).toHaveTextContent(/1\.a3 [+−]\d\.\d, loses \d+%/);
    expect(screen.getByText('Why:').parentElement).toHaveTextContent('Takes the center');
    const next = screen.getByRole('button', { name: 'Next' });
    await waitFor(() => expect(next).toHaveFocus());
    fireEvent.click(next);
    expect(await screen.findByText('After 1... e5, find your move as White.')).toBeInTheDocument();
  });

  it('falls back to the user’s note when no guide explains the move', async () => {
    const { services, rep } = await italian({ guides: [] });
    const e4 = (await services.repertoires.listEdges(rep.id)).find((e) => e.san === 'e4')!;
    await services.builder.setNote(e4.id, 'Grab the center and open lines for the bishop.');
    await openTrain(services);
    typeMove('a3');
    const feedback = await screen.findByText(/Not this time/);
    expect(feedback).toHaveTextContent('Not this time. You played a3; your repertoire move is e4.');
    expect(screen.getByText('Grab the center and open lines for the bishop.')).toBeInTheDocument();
    const next = screen.getByRole('button', { name: 'Next' });
    await waitFor(() => expect(next).toHaveFocus());
    expect(screen.queryByLabelText('Or type your move (SAN)')).not.toBeInTheDocument();
    fireEvent.click(next);
    expect(await screen.findByText('After 1... e5, find your move as White.')).toBeInTheDocument();
    const [logged] = await services.logs.query({ text: 'ui.drill_answered' });
    expect(logged?.data).toMatchObject({ correct: false, grade: 'again' });
  });

  it('gives a hint on the expected piece and grades the answer as hard', async () => {
    const { services } = await italian({ guides: [] });
    const review = vi.spyOn(services.training, 'review');
    await openTrain(services);
    fireEvent.click(screen.getByRole('button', { name: 'Hint' }));
    expect(screen.getByText('Hint: move the piece on e2.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hint' })).toBeDisabled();
    typeMove('e4');
    expect(await screen.findByText(/Correct: e4 \(with a hint\)/)).toBeInTheDocument();
    expect(review).toHaveBeenCalledWith(expect.any(String), 'e4', { usedHint: true });
    expect(await review.mock.results[0]!.value).toMatchObject({ grade: 'hard' });
  });

  it('refuses an illegal typed move without grading it', async () => {
    const { services } = await italian();
    const review = vi.spyOn(services.training, 'review');
    await openTrain(services);
    typeMove('Ke5');
    expect(screen.getByRole('alert')).toHaveTextContent('“Ke5” is not a legal move here.');
    expect(review).not.toHaveBeenCalled();
  });

  it('plays a move by clicking the piece and then the square', async () => {
    const { services } = await italian();
    const review = vi.spyOn(services.training, 'review');
    await openTrain(services);
    fireEvent.click(document.getElementById('drill-board-square-e2')!);
    fireEvent.click(document.getElementById('drill-board-square-e4')!);
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.any(String), 'e4', { usedHint: false }));
  });

  it('puts a card missed in a game first and tags it', async () => {
    const { services } = await italian();
    const game = { id: 'g1', playerColor: 'white', playedAt: Date.now() - 1000, sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] } as unknown as Game;
    await services.training.applyGameFeedback(game);
    await openTrain(services);
    expect(screen.getByText('Missed in a game')).toBeInTheDocument();
    expect(screen.getByText('After 2... Nc6, find your move as White.')).toBeInTheDocument();
  });

  it('finishes the session and filters by repertoire', async () => {
    const { services, rep } = await italian({ guides: [] });
    await openTrain(services, `/train?repertoire=${rep.id}`);
    expect(screen.getByText(/Training “Italian” only/)).toBeInTheDocument();
    for (const [san, prompt] of [
      ['e4', 'After 1... e5'],
      ['Nf3', 'After 2... Nc6'],
    ] as const) {
      typeMove(san);
      expect(await screen.findByText(new RegExp(prompt), {}, { timeout: 2000 })).toBeInTheDocument();
    }
    typeMove('Bb5');
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    const done = await screen.findByRole('heading', { name: 'Session complete' });
    expect(done.parentElement).toHaveTextContent('2 of 3 correct, 1 playable.');
  });

  it('explains an empty deck and a deck with nothing due', async () => {
    const empty = createMockServices({ plyDelayMs: 60_000, seedRepertoires: false });
    const view = renderApp(empty, '/train');
    expect(await screen.findByRole('heading', { name: 'No cards yet' })).toBeInTheDocument();
    view.unmount();

    const { services } = await italian();
    for (const card of await services.training.dueCards()) await services.training.review(card.id, card.expectedSan);
    renderApp(services, '/train');
    expect(await screen.findByRole('heading', { name: 'All done for now' })).toBeInTheDocument();
    expect(screen.getByText('The next card is due tomorrow.')).toBeInTheDocument();
  });

  it('orients the board to Black for a Black repertoire', async () => {
    const services = createMockServices({ plyDelayMs: 60_000, judgeDelayMs: 0, seedRepertoires: false });
    await services.builder.createFromOpening({ name: 'Caro', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
    await openTrain(services);
    expect(screen.getByRole('group', { name: 'Training board' })).toHaveAttribute('data-orientation', 'black');
    expect(screen.getByText('After 1. e4, find your move as Black.')).toBeInTheDocument();
  });

  it('is also the Review tab of a repertoire, limited to its cards', async () => {
    const { services, rep } = await italian();
    await services.builder.createFromOpening({ name: 'Caro', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
    renderApp(services, `/openings/${rep.id}?tab=review`);
    const drill = await screen.findByRole('region', { name: 'Italian' });
    expect(screen.getByTestId('cards-left')).toHaveTextContent('3 cards left');
    expect(await within(drill).findByText('From the opening book')).toBeInTheDocument();
    typeMove('d4');
    expect(await screen.findByText(/^Playable — your repertoire plays/)).toBeInTheDocument();
  });
});
