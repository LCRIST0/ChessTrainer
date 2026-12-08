import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { DetectedLine } from '@/core/contracts';
import { resetLogging } from '@/log';
import { createMockServices, type MockServices } from '../mocks/mockServices';
import { START_FEN, epdOf, playTyped } from '../lib/openings';
import { renderApp } from '../test-utils';

function make(over = {}): MockServices {
  return createMockServices({ plyDelayMs: 60_000, explorerDelayMs: 0, judgeDelayMs: 0, ...over });
}

const location = () => screen.getByTestId('location').textContent;
const stepCard = () => document.querySelector('.walkthrough .step-card') as HTMLElement;
const progress = () => screen.getByTestId('learn-progress').textContent;

async function seededCaro(services: MockServices) {
  await services.trainerReady;
  return (await services.repertoires.listRepertoires()).find((r) => /Caro-Kann/.test(r.name))!.id;
}

/** Caro-Kann Classical from "games", where the usual 4…Bf5 is flagged in favor of 4…Nd7. */
function flaggedLine(): DetectedLine {
  const san = ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6'];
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
      ...(side === 'opponent' ? { share: 0.7 } : {}),
      ...(s === 'Bf5' ? { engineWarning: { winProbLoss: 0.08, betterSan: 'Nd7' } } : {}),
    };
    fen = played.fen;
    return edge;
  });
  return {
    color: 'black',
    family: 'Caro-Kann Defense',
    name: 'Caro-Kann Defense: Classical Variation',
    games: 9,
    results: { games: 9, wins: 3, draws: 1, losses: 5, score: 3.5 / 9 },
    edges,
  };
}

beforeEach(() => resetLogging());
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('RepertoireScreen tabs', () => {
  it('opens on Learn, switches tabs by click and arrow keys, and keeps the tab in the URL', async () => {
    const services = make();
    const id = await seededCaro(services);
    renderApp(services, `/openings/${id}`);
    const tabs = await screen.findByRole('tablist', { name: 'Repertoire' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Learn', 'Practice', 'Review', 'Edit']);
    expect(screen.getByRole('tab', { name: 'Learn' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'rep-tab-learn');

    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    expect(await screen.findByRole('region', { name: 'Moves' })).toBeInTheDocument();
    expect(location()).toBe(`/openings/${id}?tab=edit`);

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Edit' }), { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Review' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Review' })).toHaveFocus();
    expect(location()).toBe(`/openings/${id}?tab=review`);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Review' }), { key: 'Home' });
    expect(location()).toBe(`/openings/${id}`);
  });

  it('only the Edit tab changes the repertoire; Learn and Practice boards do not edit', async () => {
    const services = make();
    const id = await seededCaro(services);
    const edits = [vi.spyOn(services.builder, 'setUserMove'), vi.spyOn(services.builder, 'addOpponentMove'), vi.spyOn(services.builder, 'removeMove')];
    renderApp(services, `/openings/${id}`);
    await screen.findByRole('region', { name: 'Main line, move by move' });
    // Learn: a browse-only board, no move entry.
    expect(screen.queryByLabelText(/^Type (your move|an opponent reply)/)).not.toBeInTheDocument();
    fireEvent.click(document.getElementById('learn-board-square-e2')!);
    fireEvent.click(document.getElementById('learn-board-square-e4')!);
    expect(progress()).toBe('0 / 16');

    // Practice: moves are checked, never saved into the tree.
    fireEvent.click(screen.getByRole('tab', { name: 'Practice' }));
    await screen.findByText('After 1. e4, play your move as Black.');
    fireEvent.change(screen.getByLabelText('Or type your move (SAN)'), { target: { value: 'c6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(await screen.findByText(/Repertoire move: 1…c6/)).toBeInTheDocument();
    for (const spy of edits) expect(spy).not.toHaveBeenCalled();

    // Edit: the same kind of input does change the tree.
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    expect(await screen.findByText(/Moves you play on this board change the repertoire/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type your move (SAN)'), { target: { value: 'c5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set move' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Replace your move' })).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(edits[0]).toHaveBeenCalledTimes(1));
  });
});

describe('Learn tab', () => {
  it('shows the written guide and walks through its main line with the why of each move', async () => {
    const services = make();
    const id = await seededCaro(services);
    renderApp(services, `/openings/${id}`);
    const guide = await screen.findByRole('region', { name: 'Caro-Kann Defense: the ideas' });
    expect(guide).toHaveTextContent(/solid answer to 1\.e4/);
    expect(within(guide).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Goals',
      'Pawn structure',
      'Plans',
      'Common mistakes',
    ]);
    expect(guide).toHaveTextContent('Playing …e6 before …Bf5');

    const walk = screen.getByRole('region', { name: 'Main line, move by move' });
    expect(within(walk).getByRole('group', { name: 'Walkthrough board, start position' })).toHaveAttribute('data-orientation', 'black');
    expect(stepCard()).toHaveTextContent('Start position. Press Next to see 1.e4');

    fireEvent.click(within(walk).getByRole('button', { name: 'Next →' }));
    expect(progress()).toBe('1 / 16');
    expect(stepCard()).toHaveTextContent('1.e4opponent');
    expect(stepCard()).toHaveTextContent('White takes the center');

    // Arrow keys step too.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(progress()).toBe('2 / 16');
    expect(stepCard()).toHaveTextContent('1…c6your move');
    expect(within(stepCard()).getByText('From the opening book')).toHaveClass('origin-tag');
    expect(stepCard()).toHaveTextContent('Prepares …d5');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(progress()).toBe('1 / 16');

    // Jump from the move list; the repertoire's own move shows where it came from.
    fireEvent.click(within(walk).getByRole('button', { name: '3…Bf5, your move' }));
    expect(stepCard()).toHaveTextContent('The bishop comes out before …e6');
    expect(within(stepCard()).getByText('Popular at your rating')).toBeInTheDocument();
    expect(within(walk).getByRole('group', { name: 'Walkthrough board, after 3…Bf5' })).toBeInTheDocument();

    const steps = await services.logs.query({ text: 'ui.learn_step' });
    expect(steps.map((e) => e.data?.ply)).toEqual([6, 1, 2, 1]);
    expect(steps[0]?.data).toMatchObject({ guideId: 'caro-kann-black', repertoireId: id });
  });

  it('without a guide, walks the repertoire main line with notes and checks a move with the engine on request', async () => {
    const services = make({ seedRepertoires: false });
    const judge = vi.spyOn(services.judge, 'judge');
    const rep = await services.builder.createFromOpening({ name: 'Scandinavian Defense', color: 'black', startSan: ['e4', 'd5'], source: 'catalog' });
    const d5 = (await services.repertoires.listEdges(rep.id)).find((e) => e.san === 'd5')!;
    await services.builder.setNote(d5.id, 'Hit e4 at once.');
    renderApp(services, `/openings/${rep.id}`);
    expect(await screen.findByText('No written guide for this opening yet.')).toBeInTheDocument();
    const walk = screen.getByRole('region', { name: 'Your main line, move by move' });
    expect(progress()).toBe('0 / 2');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(stepCard()).toHaveTextContent('1…d5your move');
    expect(stepCard()).toHaveTextContent('Hit e4 at once.');
    expect(judge).not.toHaveBeenCalled();
    fireEvent.click(within(walk).getByRole('button', { name: 'Check with engine' }));
    expect(await within(walk).findByText(/^Engine check:/)).toBeInTheDocument();
    expect(walk.querySelector('.verdict-line')).toHaveTextContent(/1…d5 (is the engine's top choice \([+−]\d\.\d\)|[+−]\d\.\d, loses \d+% · best 1…\w+ [+−]\d\.\d)/);
    expect(judge).toHaveBeenCalledWith(expect.stringContaining(' b KQkq'), 'd5');
    const [step] = await services.logs.query({ text: 'ui.learn_step' });
    expect(step?.data).toMatchObject({ guideId: null, ply: 2 });
  });

  it('shows where each move came from and what replaced a flagged move from your games', async () => {
    const services = make({ seedRepertoires: false, guides: [] });
    const rep = await services.builder.createFromDetected(flaggedLine());
    renderApp(services, `/openings/${rep.id}`);
    const changes = await screen.findByRole('region', { name: 'What changed from your games' });
    const text = 'You usually played 4…Bf5 here (−8% per the engine); this repertoire uses 4…Nd7.';
    expect(changes).toHaveTextContent(text);
    expect(within(changes).getByText('After 1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4')).toHaveClass('change-line');

    const walk = screen.getByRole('region', { name: 'Your main line, move by move' });
    fireEvent.click(within(walk).getByRole('button', { name: '1…c6, your move' }));
    expect(within(stepCard()).getByText('From your games')).toBeInTheDocument();
    fireEvent.click(within(walk).getByRole('button', { name: '4…Nd7, your move' }));
    expect(within(stepCard()).getByText('Engine move')).toBeInTheDocument();
    expect(stepCard()).toHaveTextContent(text);
    // The line ends at the replaced move: what followed 4…Bf5 no longer applies.
    expect(progress()).toBe('8 / 8');

    // The editor shows the same facts for the selected move.
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    fireEvent.click(within(await screen.findByLabelText('Move tree')).getByRole('button', { name: '4… Nd7, your move' }));
    const selected = document.querySelector('.selected-move') as HTMLElement;
    expect(within(selected).getByText('Engine move')).toBeInTheDocument();
    expect(selected).toHaveTextContent(text);
  });
});
