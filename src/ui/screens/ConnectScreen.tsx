import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { SyncProgress, SyncResult, Usernames } from '@/core/contracts';
import type { Site } from '@/core/types';
import { useServices } from '../services';
import { usePersistentUsernames } from '../hooks/usePersistentUsernames';
import { QueuePanel } from '../components/QueuePanel';
import { LichessTokenPanel } from '../components/LichessTokenPanel';
import { SITE_NAMES } from '../lib/format';
import { siteLogLink } from '../lib/logs';
import { getLogger } from '@/log';

const log = getLogger('ui');

type SiteProgress = Partial<Record<Site, SyncProgress>>;

function clean(u: Usernames): Usernames {
  return { lichess: u.lichess?.trim() || undefined, chesscom: u.chesscom?.trim() || undefined };
}

export function ConnectScreen() {
  const services = useServices();
  const [saved, setSaved] = usePersistentUsernames();
  const [lichess, setLichess] = useState(saved.lichess ?? '');
  const [chesscom, setChesscom] = useState(saved.chesscom ?? '');
  const [syncing, setSyncing] = useState(false);
  const [siteProgress, setSiteProgress] = useState<SiteProgress>({});
  const [result, setResult] = useState<SyncResult | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const [syncFailed, setSyncFailed] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const usernames = clean({ lichess, chesscom });
    if (!usernames.lichess && !usernames.chesscom) {
      setFormError('Enter at least one username.');
      return;
    }
    setFormError(undefined);
    log.info('ui.sync_clicked', 'Sync clicked', {
      sites: (['lichess', 'chesscom'] as const).filter((s) => usernames[s]),
    });
    setSaved(usernames);
    setSyncing(true);
    setResult(undefined);
    setSyncFailed(false);
    setSiteProgress({});
    try {
      const res = await services.sync(usernames, (p) => setSiteProgress((prev) => ({ ...prev, [p.site]: p })));
      setResult(res);
    } catch (err) {
      setSyncFailed(true);
      setFormError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const sites = (Object.keys(siteProgress) as Site[]).sort();

  return (
    <div className="stack">
      <section className="panel" aria-labelledby="connect-heading">
        <h1 id="connect-heading">Connect your accounts</h1>
        <p className="muted">Fill in one or both. Only public games are imported.</p>
        <form onSubmit={onSubmit} className="connect-form" noValidate>
          <div className="field">
            <label htmlFor="lichess-username">Lichess username</label>
            <input
              id="lichess-username"
              name="lichess"
              autoComplete="off"
              spellCheck={false}
              value={lichess}
              onChange={(e) => setLichess(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="chesscom-username">Chess.com username</label>
            <input
              id="chesscom-username"
              name="chesscom"
              autoComplete="off"
              spellCheck={false}
              value={chesscom}
              onChange={(e) => setChesscom(e.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync games'}
          </button>
          {formError && (
            <p role="alert" className="error">
              {formError}
              {syncFailed && (
                <>
                  {' '}
                  <Link to="/log?level=warn,error">See what happened</Link>
                </>
              )}
            </p>
          )}
        </form>

        {sites.length > 0 && (
          <ul className="sync-list" aria-label="Sync progress" aria-live="polite">
            {sites.map((site) => {
              const p = siteProgress[site];
              if (!p) return null;
              return (
                <li key={site} className={p.error ? 'error' : undefined}>
                  <strong>{SITE_NAMES[site]}:</strong>{' '}
                  {p.error ? (
                    <>
                      Error — {p.error} <Link to={siteLogLink(site)}>See what happened</Link>
                    </>
                  ) : (
                    `${p.imported} games ${p.done ? 'checked. Done.' : 'checked…'}`
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {result && (
          <p role="status" className="sync-result">
            {result.newGames === 1 ? '1 new game imported.' : `${result.newGames} new games imported.`}
            {result.errors.length > 0 &&
              ` ${result.errors.length === 1 ? '1 site' : `${result.errors.length} sites`} failed.`}
          </p>
        )}
      </section>
      <LichessTokenPanel />
      <QueuePanel />
    </div>
  );
}
