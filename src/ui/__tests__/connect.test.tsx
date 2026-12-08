import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { createMockServices } from '../mocks/mockServices';
import { USERNAMES_STORAGE_KEY } from '../hooks/usePersistentUsernames';
import { renderApp } from '../test-utils';

// No demo repertoires: their seeding competes with the sync timers and Connect does not need them.
const fast = () => createMockServices({ syncStepMs: 0, plyDelayMs: 60_000, seedRepertoires: false });

describe('ConnectScreen', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('persists usernames and calls sync with them', async () => {
    const services = fast();
    const sync = vi.spyOn(services, 'sync');
    const view = renderApp(services);

    fireEvent.change(screen.getByLabelText('Lichess username'), { target: { value: '  demo_player ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sync games' }));

    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    expect(sync.mock.calls[0]?.[0]).toEqual({ lichess: 'demo_player', chesscom: undefined });
    expect(JSON.parse(localStorage.getItem(USERNAMES_STORAGE_KEY) ?? '{}')).toEqual({ lichess: 'demo_player' });

    expect(await screen.findByRole('status')).toHaveTextContent('0 new games imported.');
    expect(screen.getByRole('list', { name: 'Sync progress' })).toHaveTextContent(/Lichess:.*Done/);

    // A fresh mount reads the saved names back.
    view.unmount();
    renderApp(fast());
    expect(screen.getByLabelText('Lichess username')).toHaveValue('demo_player');
    expect(screen.getByLabelText('Chess.com username')).toHaveValue('');
  });

  it('requires at least one username', () => {
    const services = fast();
    const sync = vi.spyOn(services, 'sync');
    renderApp(services);
    fireEvent.click(screen.getByRole('button', { name: 'Sync games' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter at least one username.');
    expect(sync).not.toHaveBeenCalled();
  });

  it('shows a per-site error', async () => {
    renderApp(fast());
    fireEvent.change(screen.getByLabelText('Lichess username'), { target: { value: 'demo_player' } });
    fireEvent.change(screen.getByLabelText('Chess.com username'), { target: { value: 'unknown_user' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sync games' }));
    expect(await screen.findByText(/Error — User "unknown_user" was not found/)).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('1 site failed.');
  });

  it('links a failed site to its log and logs the click', async () => {
    const services = fast();
    renderApp(services);
    fireEvent.change(screen.getByLabelText('Lichess username'), { target: { value: 'demo_player' } });
    fireEvent.change(screen.getByLabelText('Chess.com username'), { target: { value: 'unknown_user' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sync games' }));

    const link = await screen.findByRole('link', { name: 'See what happened' });
    expect(link).toHaveAttribute('href', '/log?scope=import.chesscom,sync,http&level=warn,error');
    const [clicked] = await services.logs.query({ text: 'ui.sync_clicked' });
    expect(clicked?.data).toEqual({ sites: ['lichess', 'chesscom'] });

    fireEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'Activity log' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/log?scope=import.chesscom,sync,http&level=warn,error');
    expect(await screen.findByText('chesscom answered 404: user not found')).toBeInTheDocument();
  });

  it('still syncs when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const services = fast();
    const sync = vi.spyOn(services, 'sync');
    renderApp(services);
    fireEvent.change(screen.getByLabelText('Chess.com username'), { target: { value: 'demo_player' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sync games' }));
    await waitFor(() => expect(sync).toHaveBeenCalledWith({ lichess: undefined, chesscom: 'demo_player' }, expect.any(Function)));
  });
});

describe('QueuePanel', () => {
  it('shows counts and toggles pause/resume', async () => {
    const services = createMockServices({ plyDelayMs: 60_000 });
    renderApp(services);
    const start = services.queue.progress();
    expect(start.pending).toBe(2);
    expect(screen.getByText('Analysis runs on this device.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Analysis progress' })).toBeInTheDocument();
    expect(screen.getByText('Paused.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(services.queue.progress().running).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(services.queue.progress().running).toBe(false);
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    const ui = await services.logs.query({ scopes: ['ui'], text: 'ui.queue_' });
    expect(ui.map((e) => e.event)).toEqual(['ui.queue_paused', 'ui.queue_resumed']);
  });

  it('shows the game being analyzed and its ply', async () => {
    vi.useFakeTimers();
    try {
      const services = createMockServices({ plyDelayMs: 10 });
      renderApp(services);
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35);
      });
      expect(screen.getByText(/Analyzing vs SlowAndSteady — ply \d+ of 37/)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(services.queue.progress()).toMatchObject({ pending: 0, running: false });
      expect(screen.getByText('Idle. Nothing waiting.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
