// A realistic demo log: one page load where the Lichess sync succeeds and the
// Chess.com sync fails with "Failed to fetch" after three attempts, then the
// engine analyzes the new games. Plus two entries from an earlier page load,
// so the "This session only" filter has something to hide.

import { DAY_MS } from '@/core/constants';
import type { LogEntry, LogErrorInfo, LogLevel, LogScope } from '@/core/types';

const ORIGIN = 'http://localhost:5173';
const LICHESS_URL = 'https://lichess.org/api/games/user/demo_player?since=1764000000000&pgnInJson=true&clocks=true';
const ARCHIVES_URL = 'https://api.chess.com/pub/player/demo_player/games/archives';

const failedToFetch: LogErrorInfo = {
  name: 'TypeError',
  message: 'Failed to fetch',
  stack: `TypeError: Failed to fetch\n    at fetchWithRetry (${ORIGIN}/src/import/http.ts:52:23)\n    at async ChessComSource.fetchGames (${ORIGIN}/src/import/chesscom.ts:74:22)`,
};

const chesscomNetworkError: LogErrorInfo = {
  name: 'Error',
  message: 'Chess.com: network error (Failed to fetch)',
  stack: `Error: Chess.com: network error (Failed to fetch)\n    at fetchWithRetry (${ORIGIN}/src/import/http.ts:61:13)\n    at async ChessComSource.fetchGames (${ORIGIN}/src/import/chesscom.ts:74:22)\n    at async syncSite (${ORIGIN}/src/import/sync.ts:33:17)`,
  cause: failedToFetch,
};

/** Session id in the same shape the logger generates. */
function sessionAt(at: number, suffix: string): string {
  return `${new Date(at).toISOString().replace(/[-:]/g, '').slice(0, 15)}-${suffix}`;
}

export function buildDemoLog(now: number, session: string): LogEntry[] {
  const start = now - 6 * 60 * 1000;
  const entry =
    (sessionId: string, base: number) =>
    (
      offsetMs: number,
      level: LogLevel,
      scope: LogScope,
      event: string,
      message: string,
      data?: Record<string, unknown>,
      error?: LogErrorInfo,
    ): LogEntry => {
      const e: LogEntry = { at: base + offsetMs, session: sessionId, level, scope, event, message };
      if (data) e.data = data;
      if (error) e.error = error;
      return e;
    };

  const prevStart = now - DAY_MS;
  const prev = entry(sessionAt(prevStart, 'prev01'), prevStart);
  const cur = entry(session, start);
  const chesscom = { site: 'chesscom', url: ARCHIVES_URL };
  const lichess = { site: 'lichess', url: LICHESS_URL };
  const engineId = 'stockfish-19-lite-single';

  return [
    prev(0, 'info', 'app', 'app.start', 'App started', { appVersion: '0.1.0', online: true }),
    prev(4_200, 'info', 'sync', 'sync.finished', 'Sync finished', { newGames: 3, errors: 0, ms: 2_910 }),

    cur(0, 'info', 'app', 'app.start', 'App started', {
      appVersion: '0.1.0',
      language: 'en-US',
      online: true,
      hardwareConcurrency: 8,
      crossOriginIsolated: false,
      timezone: 'America/Sao_Paulo',
    }),
    cur(45, 'debug', 'openings', 'openings.loaded', 'Opening names loaded', { count: 3_412, ms: 41 }),
    cur(12_000, 'info', 'ui', 'ui.sync_clicked', 'Sync clicked', { sites: ['lichess', 'chesscom'] }),
    cur(12_004, 'info', 'sync', 'sync.started', 'Sync started for lichess and chesscom', {
      sites: [
        { site: 'lichess', username: 'demo_player' },
        { site: 'chesscom', username: 'demo_player' },
      ],
    }),
    cur(12_010, 'debug', 'import.lichess', 'http.request', 'Requesting Lichess games', { ...lichess, attempt: 1 }),
    cur(12_012, 'debug', 'import.chesscom', 'http.request', 'Requesting the Chess.com archive list', { ...chesscom, attempt: 1 }),
    cur(12_398, 'warn', 'import.chesscom', 'http.retry', 'Chess.com request failed; retrying in 1 s (attempt 1 of 3)', { ...chesscom, attempt: 1, ms: 386, delayMs: 1_000, hint: 'cors_or_network' }, failedToFetch),
    cur(12_431, 'debug', 'import.lichess', 'http.response', 'Lichess answered 200', { ...lichess, status: 200, ms: 421 }),
    cur(12_812, 'info', 'import.lichess', 'import.games_parsed', 'Lichess: 14 games parsed', { site: 'lichess', count: 14, ms: 802 }),
    cur(12_850, 'info', 'storage', 'storage.games_saved', '14 games saved, 6 of them new', { site: 'lichess', total: 14, added: 6 }),
    cur(12_852, 'info', 'sync', 'sync.site_done', 'lichess: 6 new games', { site: 'lichess', newGames: 6 }),
    cur(13_402, 'debug', 'import.chesscom', 'http.request', 'Requesting the Chess.com archive list', { ...chesscom, attempt: 2 }),
    cur(13_655, 'warn', 'import.chesscom', 'http.retry', 'Chess.com request failed; retrying in 2 s (attempt 2 of 3)', { ...chesscom, attempt: 2, ms: 253, delayMs: 2_000, hint: 'cors_or_network' }, failedToFetch),
    cur(15_660, 'debug', 'import.chesscom', 'http.request', 'Requesting the Chess.com archive list', { ...chesscom, attempt: 3 }),
    cur(15_902, 'error', 'import.chesscom', 'http.failed', 'Chess.com could not be reached after 3 attempts. A network problem, a browser extension or a firewall may be blocking it.', { ...chesscom, attempt: 3, ms: 3_890, hint: 'cors_or_network' }, chesscomNetworkError),
    cur(15_905, 'error', 'sync', 'sync.site_failed', 'chesscom: sync failed', { site: 'chesscom', username: 'demo_player' }, chesscomNetworkError),
    cur(15_930, 'info', 'sync', 'sync.finished', 'Sync finished', { newGames: 6, errors: 1, pruned: 0, enqueued: 6, ms: 3_926 }),
    cur(15_940, 'debug', 'engine', 'engine.init', 'Loading Stockfish', { build: engineId, threads: 1 }),
    cur(16_790, 'info', 'engine', 'engine.ready', 'Engine ready', { engine: engineId, ms: 850 }),
    cur(16_795, 'info', 'queue', 'queue.started', 'Analysis started, 6 games waiting', { pending: 6 }),
    cur(41_310, 'info', 'analyzer', 'analyzer.game_done', 'Game analyzed', { gameId: 'lichess:Kq7xR2pD', plies: 62, deepRechecks: 7, ms: 24_515 }),
    cur(41_312, 'debug', 'queue', 'queue.game_done', 'Analysis saved', { gameId: 'lichess:Kq7xR2pD', pending: 5 }),
    cur(63_870, 'info', 'analyzer', 'analyzer.game_done', 'Game analyzed', { gameId: 'lichess:a81TzQmW', plies: 48, deepRechecks: 4, ms: 22_556 }),
    cur(63_873, 'debug', 'queue', 'queue.game_done', 'Analysis saved', { gameId: 'lichess:a81TzQmW', pending: 4 }),
    cur(96_020, 'warn', 'analyzer', 'analyzer.slow_position', 'A position took longer than expected; continuing', { gameId: 'lichess:pX40aLeB', ply: 37, depth: 18, ms: 6_140 }),
    cur(118_400, 'info', 'analyzer', 'analyzer.game_done', 'Game analyzed', { gameId: 'lichess:pX40aLeB', plies: 81, deepRechecks: 11, ms: 54_527 }),
    cur(201_550, 'info', 'queue', 'queue.drained', 'All queued games analyzed', { done: 6, errors: 0, ms: 184_755 }),
  ];
}
