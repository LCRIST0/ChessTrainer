import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { resetLogging } from '@/log';
import { createMockServices } from '../mocks/mockServices';
import { renderApp } from '../test-utils';
import { playTyped, START_FEN } from '../lib/openings';

const WAIT = { timeout: 3000 };

/** Caro-Kann for Black: 1.e4 c6 2.d4 d5, and 2.Nc3 d5 when `branches` is set. */
async function caro(opts: { judgeDelayMs?: number; branches?: boolean } = {}) {
  const services = createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: opts.judgeDelayMs ?? 0, seedRepertoires: false });
  const rep = await services.builder.createFromOpening({ name: 'Caro', color: 'black', startSan: ['e4', 'c6'], source: 'catalog' });
  const afterC6 = playTyped(playTyped(START_FEN, 'e4')!.fen, 'c6')!.fen;
  for (const reply of opts.branches ? ['d4', 'Nc3'] : ['d4']) {
    await services.builder.addOpponentMove(rep.id, afterC6, reply);
    await services.builder.setUserMove(rep.id, playTyped(afterC6, reply)!.fen, 'd5');
  }
  return { services, rep };
}

async function openPractice(services: ReturnType<typeof createMockServices>, id: string) {
  renderApp(services, `/openings/${id}?tab=practice`);
  return screen.findByRole('region', { name: 'Play the line' });
}

const play = (san: string) => {
  fireEvent.change(screen.getByLabelText('Or type your move (SAN)'), { target: { value: san } });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
};
const line = () => screen.getByLabelText('Line so far').textContent;

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('Practice tab', () => {
  it('plays White’s first move for a Black repertoire, answers repertoire moves and completes the line', async () => {
    const { services, rep } = await caro();
    const panel = await openPractice(services, rep.id);
    expect(within(panel).getByRole('group', { name: 'Practice board' })).toHaveAttribute('data-orientation', 'black');
    expect(await screen.findByText('After 1. e4, play your move as Black.')).toBeInTheDocument();
    // White's first move already counts as practiced.
    expect(await screen.findByText('Opponent replies practiced: 1 of 2')).toBeInTheDocument();

    play('c6');
    expect(await screen.findByText(/Repertoire move: 1…c6/)).toBeInTheDocument();
    // The reason is there but folded away.
    const why = screen.getByText('Why this move').closest('details')!;
    expect(why).not.toHaveAttribute('open');
    expect(why).toHaveTextContent('Prepares …d5');
    expect(screen.getByText('The opponent is moving…')).toBeInTheDocument();
    expect(await screen.findByText('After 2. d4, play your move as Black.', {}, WAIT)).toBeInTheDocument();
    expect(line()).toBe('1. e4 c6 2. d4');

    play('d5');
    const done = await screen.findByRole('heading', { name: 'Line complete' }, WAIT);
    expect(done.parentElement).toHaveTextContent('2 right · 0 playable · 0 mistakes');
    expect(line()).toBe('1. e4 c6 2. d4 d5');
    expect(screen.getByText('Opponent replies practiced: 2 of 2')).toBeInTheDocument();

    const moves = await services.logs.query({ text: 'ui.practice_move' });
    expect(moves.map((e) => e.data?.kind)).toEqual(['repertoire', 'repertoire']);
    const [complete] = await services.logs.query({ text: 'ui.practice_line_complete' });
    expect(complete?.data).toMatchObject({ right: 2, playable: 0, mistakes: 0 });
  });

  it('accepts a playable move, shows the repertoire move and its idea, then continues with it', async () => {
    const { services, rep } = await caro();
    await openPractice(services, rep.id);
    await screen.findByText('After 1. e4, play your move as Black.');
    play('e5');
    const box = (await screen.findByText('Good move, but not your repertoire move.')).parentElement!;
    expect(box).toHaveClass('feedback-playable');
    expect(box).toHaveTextContent('You played 1…e5. Your repertoire plays 1…c6 (arrow on the board)');
    expect(within(box).getByText('From the opening book')).toBeInTheDocument();
    expect(box).toHaveTextContent('Prepares …d5');
    expect(box.querySelector('.verdict-line')).toHaveTextContent("Engine check: 1…e5 is the engine's top choice");
    // The board continues with the repertoire move.
    expect(line()).toBe('1. e4 c6');
    fireEvent.click(within(box).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('After 2. d4, play your move as Black.', {}, WAIT)).toBeInTheDocument();
    const [move] = await services.logs.query({ text: 'ui.practice_move' });
    expect(move?.data).toMatchObject({ kind: 'playable', ply: 2 });
  });

  it('marks a mistake, thinks while the engine runs, and offers Try again and Show move', async () => {
    const { services, rep } = await caro({ judgeDelayMs: 30 });
    await openPractice(services, rep.id);
    await screen.findByText('After 1. e4, play your move as Black.');
    play('a6');
    expect(screen.getByText('Checking your move with the engine…')).toHaveAttribute('role', 'status');
    const box = (await screen.findByText('1…a6 is a mistake here.')).parentElement!;
    expect(box).toHaveClass('feedback-mistake');
    expect(box.querySelector('.verdict-line')).toHaveTextContent(/1…a6 [+−]\d\.\d, loses \d+% · best 1…e5/);
    expect(box).not.toHaveTextContent('Your repertoire plays');

    fireEvent.click(within(box).getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('After 1. e4, play your move as Black.')).toBeInTheDocument();
    play('c6');
    expect(await screen.findByText('After 2. d4, play your move as Black.', {}, WAIT)).toBeInTheDocument();

    play('h5');
    const second = (await screen.findByText('2…h5 is a mistake here.')).parentElement!;
    fireEvent.click(within(second).getByRole('button', { name: 'Show move' }));
    expect(second).toHaveTextContent('Your repertoire plays 2…d5');
    expect(line()).toBe('1. e4 c6 2. d4 d5');
    fireEvent.click(within(second).getByRole('button', { name: 'Continue' }));
    const done = await screen.findByRole('heading', { name: 'Line complete' }, WAIT);
    // Only the first try at each position counts.
    expect(done.parentElement).toHaveTextContent('0 right · 0 playable · 2 mistakes');
  });

  it('rotates to another branch on the next run', async () => {
    const { services, rep } = await caro({ branches: true });
    await openPractice(services, rep.id);
    await screen.findByText('After 1. e4, play your move as Black.');
    play('c6');
    const firstReply = await screen.findByText(/^After 2\. (d4|Nc3), play your move as Black\.$/, {}, WAIT);
    play('d5');
    await screen.findByRole('heading', { name: 'Line complete' }, WAIT);
    fireEvent.click(screen.getByRole('button', { name: 'Practice another branch' }));
    await screen.findByText('After 1. e4, play your move as Black.', {}, WAIT);
    play('c6');
    const secondReply = await screen.findByText(/^After 2\. (d4|Nc3), play your move as Black\.$/, {}, WAIT);
    expect(secondReply.textContent).not.toBe(firstReply.textContent);
    await waitFor(() => expect(screen.getByText('Opponent replies practiced: 3 of 3')).toBeInTheDocument());
  });

  it('lets a White repertoire start without an automatic move', async () => {
    const services = createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, seedRepertoires: false });
    const rep = await services.builder.createFromOpening({ name: 'Italian', color: 'white', startSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], source: 'catalog' });
    const panel = await openPractice(services, rep.id);
    expect(await screen.findByText('Play your first move as White.')).toBeInTheDocument();
    expect(within(panel).getByRole('group', { name: 'Practice board' })).toHaveAttribute('data-orientation', 'white');
    expect(line()).toBe('Starting position');
  });
});
