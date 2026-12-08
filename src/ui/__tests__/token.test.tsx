import { fireEvent, screen } from '@testing-library/react';
import { resetLogging } from '@/log';
import { createMockServices } from '../mocks/mockServices';
import { LICHESS_TOKEN_URL } from '../components/LichessTokenPanel';
import { renderApp } from '../test-utils';

const TOKEN = 'lip_secretValue123';

beforeEach(() => {
  resetLogging();
  localStorage.clear();
});
afterEach(() => {
  resetLogging();
  vi.restoreAllMocks();
});

describe('Lichess token on Connect', () => {
  it('explains why the token is needed and links to Lichess', () => {
    renderApp(createMockServices({ plyDelayMs: 60_000, seedRepertoires: false }));
    const panel = screen.getByRole('region', { name: 'Lichess token' });
    expect(panel).toHaveTextContent(/opening explorer/);
    expect(panel).toHaveTextContent(/free/);
    expect(panel).toHaveTextContent(/stored only in this browser/);
    expect(screen.getByRole('link', { name: 'Create a token on Lichess' })).toHaveAttribute('href', LICHESS_TOKEN_URL);
    expect(screen.getByLabelText('Personal access token')).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('token-status')).toHaveTextContent('No token saved yet.');
  });

  it('tests, saves and removes the token without ever showing or logging it', async () => {
    const services = createMockServices({ plyDelayMs: 60_000, seedRepertoires: false });
    const test = vi.spyOn(services.explorer, 'testToken');
    const set = vi.spyOn(services.explorer, 'setToken');
    renderApp(services);

    fireEvent.change(screen.getByLabelText('Personal access token'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test & save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Lichess did not accept this token.');
    expect(set).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Personal access token'), { target: { value: `  ${TOKEN} ` } });
    fireEvent.click(screen.getByRole('button', { name: 'Test & save' }));
    expect(await screen.findByText('The token works and is saved in this browser.')).toBeInTheDocument();
    expect(test).toHaveBeenLastCalledWith(TOKEN);
    expect(set).toHaveBeenCalledWith(TOKEN);
    expect(services.explorer.hasToken()).toBe(true);
    expect(screen.getByTestId('token-status')).toHaveTextContent('A token is saved in this browser.');

    // Never rendered back: the field is cleared and the token is nowhere in the page.
    expect(screen.getByLabelText('Replace with a new token')).toHaveValue('');
    expect(document.body.innerHTML).not.toContain('secretValue');
    const logged = await services.logs.query({ text: 'ui.token_saved' });
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(await services.logs.query({ limit: 5000 }))).not.toContain('secretValue');

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(set).toHaveBeenLastCalledWith(null);
    expect(services.explorer.hasToken()).toBe(false);
    expect(screen.getByTestId('token-status')).toHaveTextContent('No token saved yet.');
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('asks for a token before testing an empty field', () => {
    const services = createMockServices({ plyDelayMs: 60_000, seedRepertoires: false });
    const test = vi.spyOn(services.explorer, 'testToken');
    renderApp(services);
    fireEvent.click(screen.getByRole('button', { name: 'Test & save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste your token first.');
    expect(test).not.toHaveBeenCalled();
  });

  it('reports a failed check (offline) with the reason', async () => {
    const services = createMockServices({ plyDelayMs: 60_000, seedRepertoires: false });
    vi.spyOn(services.explorer, 'testToken').mockRejectedValue(new Error('You appear to be offline.'));
    renderApp(services);
    fireEvent.change(screen.getByLabelText('Personal access token'), { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole('button', { name: 'Test & save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check the token: You appear to be offline.');
    expect(services.explorer.hasToken()).toBe(false);
  });
});
