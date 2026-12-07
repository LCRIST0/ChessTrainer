import { act, fireEvent, screen, within } from '@testing-library/react';
import { createMockServices } from '../mocks/mockServices';
import { renderApp } from '../test-utils';

// Légal's mate, user plays Black: 13 plies, 10...Bxd1 is the blunder.
const LEGAL = 'lichess:l3galM8t';
// Analysis "none" fixture (Italian, 37 plies), queued in the window.
const UNANALYZED = 'chesscom:98765005';
// Outside the window with per-move evals dropped.
const SUMMARY_ONLY = 'lichess:sc0tchEG';

const path = (id: string) => `/games/${encodeURIComponent(id)}`;
const indicator = () => screen.getByTestId('ply-indicator');

async function openReview(id: string) {
  const services = createMockServices({ plyDelayMs: 60_000 });
  renderApp(services, path(id));
  await screen.findByTestId('ply-indicator');
  return services;
}

describe('ReviewScreen', () => {
  it('navigates with arrow keys, Home and End', async () => {
    await openReview(LEGAL);
    expect(indicator()).toHaveTextContent('Start');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toHaveTextContent('1. e4');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toHaveTextContent('1… e5');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toHaveTextContent('1. e4');

    fireEvent.keyDown(window, { key: 'End' });
    expect(indicator()).toHaveTextContent('7. Nd5#');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toHaveTextContent('7. Nd5#');

    fireEvent.keyDown(window, { key: 'Home' });
    expect(indicator()).toHaveTextContent('Start');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toHaveTextContent('Start');
  });

  it('navigates with the buttons', async () => {
    await openReview(LEGAL);
    const prev = screen.getByRole('button', { name: 'Previous move' });
    expect(prev).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(indicator()).toHaveTextContent('1… e5');
    fireEvent.click(prev);
    expect(indicator()).toHaveTextContent('1. e4');
    fireEvent.click(screen.getByRole('button', { name: 'Last position' }));
    expect(indicator()).toHaveTextContent('7. Nd5#');
    expect(screen.getByRole('button', { name: 'Next move' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'First position' }));
    expect(indicator()).toHaveTextContent('Start');
  });

  it('jumps to a move when it is clicked and marks it current', async () => {
    await openReview(LEGAL);
    const move = screen.getByRole('button', { name: /^5… Bxd1/ });
    fireEvent.click(move);
    expect(indicator()).toHaveTextContent('5… Bxd1');
    expect(move).toHaveAttribute('aria-current', 'step');
  });

  it('ignores arrow keys while typing in a field', async () => {
    await openReview(LEGAL);
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(indicator()).toHaveTextContent('Start');
    input.remove();
  });

  it('marks the player’s labeled moves with glyphs, not color alone', async () => {
    await openReview(LEGAL);
    const blunder = screen.getByRole('button', { name: '5… Bxd1, blunder' });
    expect(blunder).toHaveTextContent('Bxd1??');
    expect(blunder).toHaveClass('label-blunder');

    // Every flagged move shows the glyph matching its label.
    const glyphs = { inaccuracy: '?!', mistake: '?', blunder: '??' } as const;
    for (const button of screen.getAllByRole('button', { name: /, (inaccuracy|mistake|blunder)$/ })) {
      const label = /, (\w+)$/.exec(button.getAttribute('aria-label') ?? '')?.[1] as keyof typeof glyphs;
      expect(within(button).getByText(glyphs[label])).toBeInTheDocument();
    }

    // The opponent's moves are never labeled: White's moves are odd plies here.
    const whiteMove = screen.getByRole('button', { name: /^6\. Bxf7\+/ });
    expect(whiteMove.getAttribute('aria-label')).toBe('6. Bxf7+');
    expect(whiteMove.querySelector('.marker')).toBeNull();
  });

  it('shows the eval for the current ply, including mate', async () => {
    await openReview(LEGAL);
    expect(screen.getByTestId('eval-bar')).toHaveAccessibleName(/\+0\.25 pawns/);
    fireEvent.click(screen.getByRole('button', { name: /^5… Bxd1/ }));
    expect(screen.getByTestId('eval-bar')).toHaveAccessibleName('Evaluation: White mates in 2');
    fireEvent.keyDown(window, { key: 'End' });
    expect(screen.getByTestId('eval-bar')).toHaveAccessibleName('Evaluation: White has delivered mate');
  });

  it('renders the summary and jumps to the first mistake', async () => {
    await openReview(LEGAL);
    const summary = screen.getByRole('region', { name: 'Summary' });
    expect(within(summary).getByText(/%$/)).toBeInTheDocument();
    expect(within(summary).getByText('C41 Philidor Defense')).toBeInTheDocument();
    const firstMistake = within(summary).getByRole('button', { name: /^Move / });
    fireEvent.click(firstMistake);
    expect(indicator()).not.toHaveTextContent('Start');
  });

  it('shows a waiting state without analysis and updates when it arrives', async () => {
    const services = await openReview(UNANALYZED);
    expect(screen.getByRole('heading', { name: 'Waiting for analysis' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Summary' })).not.toBeInTheDocument();
    // Board and moves are still there.
    expect(screen.getByRole('button', { name: /^1\. e4/ })).toBeInTheDocument();
    expect(screen.getByTestId('eval-bar')).toHaveAccessibleName('No evaluation available');

    act(() => services.completeAnalysis(UNANALYZED));
    expect(await screen.findByRole('region', { name: 'Summary' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Waiting for analysis' })).not.toBeInTheDocument();
  });

  it('explains when per-move evals were dropped but keeps the summary', async () => {
    await openReview(SUMMARY_ONLY);
    expect(screen.getByRole('region', { name: 'Summary' })).toBeInTheDocument();
    expect(screen.getByText(/left the analyzed window/)).toBeInTheDocument();
  });

  it('shows a not-found message for unknown ids', async () => {
    renderApp(createMockServices(), path('lichess:nope'));
    expect(await screen.findByRole('heading', { name: 'Game not found' })).toBeInTheDocument();
  });
});
