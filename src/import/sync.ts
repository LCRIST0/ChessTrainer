import type { GameRepository, GameSource, OpeningLookup, SyncProgress } from '@/core/contracts';
import type { Game, Site } from '@/core/types';
import { getLogger } from '@/log';
import { SITE_LABELS, isAbortError } from './http';

const log = getLogger('sync');

export interface SyncSiteOptions {
  source: GameSource;
  repo: GameRepository;
  /** Optional: without it games are stored without eco/openingName. */
  openings?: OpeningLookup;
  username: string;
  signal?: AbortSignal;
  onProgress?: (p: SyncProgress) => void;
  /** Injectable clock for tests. */
  now?: () => number;
}

export interface SyncSiteResult {
  site: Site;
  newGames: number;
}

/**
 * Imports games newer than the last sync for one site/user.
 * SyncState only advances after the whole fetch succeeds: Lichess streams
 * newest first, so advancing on a partial import would skip older games.
 */
export async function syncSite(opts: SyncSiteOptions): Promise<SyncSiteResult> {
  const { source, repo, openings, signal, onProgress, now = Date.now } = opts;
  const site = source.site;
  // Both sites treat usernames case-insensitively; one state per account.
  const username = opts.username.trim().toLowerCase();
  const label = SITE_LABELS[site];
  let imported = 0;
  onProgress?.({ site, imported, done: false });
  const started = performance.now();

  try {
    if (!username) throw new Error(`${label}: username is empty.`);
    const state = await repo.getSyncState(site, username);
    const since = state?.lastGameAt;
    log.info('sync.site_started', `Syncing ${label} games for ${username}.`, { site, username, since: since ?? null });
    const done = log.time('sync.site_done', `${label} sync finished.`, { site });

    const fetched = await source.fetchGames(username, {
      since,
      signal,
      onGame: () => {
        imported++;
        onProgress?.({ site, imported, done: false });
      },
    });

    // Sources filter too; repeat here so the exclusive bound holds for any GameSource.
    const games = fetched
      .filter((g) => since === undefined || g.playedAt > since)
      .map((g) => withOpening(g, openings));
    const newGames = await repo.upsertGames(games);

    const newest = games.reduce((max, g) => Math.max(max, g.playedAt), since ?? -Infinity);
    const lastGameAt = Number.isFinite(newest) ? newest : undefined;
    await repo.setSyncState({
      site,
      username,
      ...(lastGameAt !== undefined ? { lastGameAt } : {}),
      lastSyncAt: now(),
    });

    done({ newGames, lastGameAt: lastGameAt ?? null });
    onProgress?.({ site, imported, done: true });
    return { site, newGames };
  } catch (err) {
    const message = readableMessage(site, err);
    onProgress?.({ site, imported, done: true, error: message });
    const ms = Math.round(performance.now() - started);
    if (isAbortError(err)) {
      log.info('sync.site_cancelled', `${label} sync cancelled.`, { site, imported, ms });
      throw err;
    }
    log.error('sync.site_failed', message, { site, imported, ms }, err);
    throw new Error(message, { cause: err });
  }
}

export function withOpening(game: Game, openings?: OpeningLookup): Game {
  const match = openings?.match(game.sanMoves);
  if (!match) return game;
  return { ...game, eco: match.eco, openingName: match.name, openingPly: match.ply };
}

function readableMessage(site: Site, err: unknown): string {
  const label = SITE_LABELS[site];
  if (isAbortError(err)) return `${label}: sync cancelled.`;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.startsWith(label) ? msg : `${label}: ${msg}`;
}
