import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { getLogger } from '@/log';
import { createMockServices } from '../mocks/mockServices';
import { renderApp } from '../test-utils';

const fast = (opts: Parameters<typeof createMockServices>[0] = {}) =>
  createMockServices({ syncStepMs: 0, plyDelayMs: 60_000, ...opts });

const location = () => screen.getByTestId('location').textContent;
const events = () => Array.from(document.querySelectorAll('.log-row .log-event')).map((n) => n.textContent);
const levels = () => Array.from(document.querySelectorAll('.log-row .log-level')).map((n) => n.textContent);
const list = () => screen.findByRole('list', { name: 'Log entries, newest first' });

async function openLog(path = '/log', services = fast()) {
  renderApp(services, path);
  await list();
  return services;
}

describe('LogScreen', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is linked from the header nav and logs the route', async () => {
    const services = fast();
    renderApp(services);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Log' }));
    expect(await screen.findByRole('heading', { name: 'Activity log' })).toBeInTheDocument();
    expect(location()).toBe('/log');
    const routes = await services.logs.query({ levels: ['debug'], text: 'ui.route' });
    expect(routes.map((e) => e.data?.path)).toEqual(['/log', '/']);
  });

  it('shows this session, newest first, without debug by default', async () => {
    await openLog();
    expect(events()[0]).toBe('app.demo_mode');
    expect(levels()).not.toContain('debug');
    expect(events()).toContain('http.failed');
    expect(events().indexOf('queue.drained')).toBeLessThan(events().indexOf('sync.started'));
    expect(screen.getByRole('checkbox', { name: 'debug' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'This session only' })).toBeChecked();
    expect(screen.getByText(/^Showing \d+ of \d+ entries in this session\./)).toBeInTheDocument();
  });

  it('level toggles update the list and the URL', async () => {
    await openLog();
    fireEvent.click(screen.getByRole('checkbox', { name: 'info' }));
    await waitFor(() => expect(location()).toBe('/log?level=warn,error'));
    await waitFor(() => expect(new Set(levels())).toEqual(new Set(['warn', 'error'])));

    fireEvent.click(screen.getByRole('checkbox', { name: 'debug' }));
    await waitFor(() => expect(location()).toBe('/log?level=debug,warn,error'));
    await waitFor(() => expect(events()).toContain('http.request'));
  });

  it('scope select and deep links filter by scope', async () => {
    await openLog('/log?scope=import.chesscom&level=warn,error');
    expect(screen.getByRole('combobox', { name: 'Scope' })).toHaveValue('import.chesscom');
    expect(screen.getByRole('checkbox', { name: 'info' })).not.toBeChecked();
    expect(events()).toEqual(['http.failed', 'http.retry', 'http.retry']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Scope' }), { target: { value: 'sync' } });
    await waitFor(() => expect(location()).toBe('/log?level=warn,error&scope=sync'));
    await waitFor(() => expect(events()).toEqual(['sync.site_failed']));
  });

  it('text search is debounced into the URL', async () => {
    await openLog();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'retry' } });
    expect(location()).toBe('/log'); // not yet: debounced
    await waitFor(() => expect(location()).toBe('/log?q=retry'));
    await waitFor(() => expect(events()).toEqual(['http.retry', 'http.retry']));
  });

  it('"This session only" hides earlier page loads', async () => {
    await openLog('/log?q=app.start');
    expect(events()).toEqual(['app.start']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'This session only' }));
    await waitFor(() => expect(location()).toBe('/log?q=app.start&session=all'));
    await waitFor(() => expect(events()).toEqual(['app.start', 'app.start']));
    expect(screen.getByText(/entries in all sessions/)).toBeInTheDocument();
  });

  it('expanding a row shows its data and the error cause chain', async () => {
    await openLog('/log?level=error&scope=import.chesscom');
    const row = screen.getByRole('button', { name: /http\.failed/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const details = document.getElementById(row.getAttribute('aria-controls')!)!;
    expect(details).toBeVisible();
    expect(within(details).getByTestId('log-data')).toHaveTextContent('"hint": "cors_or_network"');
    expect(details).toHaveTextContent('Chess.com: network error (Failed to fetch)');
    expect(details).toHaveTextContent(/Caused by\s*TypeError: Failed to fetch/);
    expect(within(details).getAllByText('Stack trace').length).toBe(2);
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it('prepends matching live entries; pause freezes the list until resumed', async () => {
    await openLog();
    act(() => {
      getLogger('import.chesscom').error('http.failed', 'Live failure', { attempt: 3 });
      getLogger('engine').debug('engine.tick', 'Hidden debug entry');
    });
    expect(events()[0]).toBe('http.failed');
    expect(screen.getByText('Live failure')).toBeInTheDocument();
    expect(screen.queryByText('Hidden debug entry')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause live' }));
    expect(screen.getByRole('button', { name: 'Resume live' })).toHaveAttribute('aria-pressed', 'true');
    act(() => getLogger('sync').info('sync.started', 'Arrived while paused'));
    expect(screen.queryByText('Arrived while paused')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resume live' }));
    expect(await screen.findByText('Arrived while paused')).toBeInTheDocument();
    act(() => getLogger('sync').info('sync.finished', 'After resume'));
    expect(screen.getByText('After resume')).toBeInTheDocument();
  });

  it('download exports the session as a dated JSON file and logs it', async () => {
    const services = fast();
    const exportJson = vi.spyOn(services.logs, 'exportJson');
    const created: Blob[] = [];
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn((b: Blob) => {
      created.push(b);
      return 'blob:log';
    });
    URL.revokeObjectURL = vi.fn();
    let clicked: HTMLAnchorElement | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked = this;
    });
    try {
      await openLog('/log', services);
      fireEvent.click(screen.getByRole('button', { name: 'Download log' }));
      await waitFor(() => expect(clicked).toBeDefined());
      expect(exportJson).toHaveBeenCalledWith({ session: services.logs.sessionId });
      expect(clicked!.download).toMatch(/^chesstrainer-log-\d{8}-\d{4}\.json$/);
      expect(clicked!.getAttribute('href')).toBe('blob:log');
      expect(created[0]!.type).toBe('application/json');
      expect(screen.getByRole('status')).toHaveTextContent(/Log downloaded \(\d+ entries\)/);
      const [logged] = await services.logs.query({ text: 'ui.log_downloaded' });
      expect(logged?.data?.count).toBeGreaterThan(20);
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
  });

  it('copy writes to the clipboard, with a fallback when it is missing', async () => {
    await openLog();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText(/Copying is not available in this browser/)).toBeInTheDocument();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByText(/Log copied \(\d+ entries\)/)).toBeInTheDocument();
      expect(writeText.mock.calls[0]?.[0]).toContain('"sync.site_failed"');
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('clear needs a second click to confirm', async () => {
    const services = fast();
    const clear = vi.spyOn(services.logs, 'clear');
    await openLog('/log', services);

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(clear).not.toHaveBeenCalled();
    const confirm = screen.getByRole('group', { name: 'Confirm clearing the log' });
    expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(clear).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Clear' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete log' }));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(events()).toEqual(['ui.log_cleared']));
    expect(screen.getByRole('status')).toHaveTextContent('Log cleared.');
  });

  it('shows an empty state, and pages through more than 500 entries', async () => {
    const services = fast({ seedLogs: false });
    renderApp(services, '/log?scope=storage');
    expect(await screen.findByText(/No log entries in this session yet|No entries match these filters/)).toBeInTheDocument();

    const app = getLogger('app');
    act(() => {
      for (let i = 0; i < 520; i++) app.info('app.tick', `tick ${i}`);
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Scope' }), { target: { value: 'app' } });
    await waitFor(() => expect(document.querySelectorAll('.log-row').length).toBe(500));
    expect(screen.getByText(/Showing 500 of 500\+ entries in this session/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load 500 more' }));
    await waitFor(() => expect(document.querySelectorAll('.log-row').length).toBe(521));
    expect(screen.queryByRole('button', { name: 'Load 500 more' })).not.toBeInTheDocument();
  });
});
