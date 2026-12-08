import { useState, type FormEvent } from 'react';
import { useServices } from '../services';
import { getLogger } from '@/log';

const log = getLogger('ui');

export const LICHESS_TOKEN_URL = 'https://lichess.org/account/oauth/token';

type Message = { kind: 'ok' | 'error'; text: string };

/** The token itself is never logged, rendered back or kept in state after saving. */
export function LichessTokenPanel() {
  const { explorer } = useServices();
  const [hasToken, setHasToken] = useState(() => explorer.hasToken());
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | undefined>();

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const token = value.trim();
    if (!token) {
      setMessage({ kind: 'error', text: 'Paste your token first.' });
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const ok = await explorer.testToken(token);
      if (ok) {
        explorer.setToken(token);
        setHasToken(true);
        setValue('');
        setMessage({ kind: 'ok', text: 'The token works and is saved in this browser.' });
        log.info('ui.token_saved', 'Lichess token tested and saved');
      } else {
        setMessage({ kind: 'error', text: 'Lichess did not accept this token. Copy it again and check that nothing is missing.' });
        log.warn('ui.token_rejected', 'Lichess rejected the token');
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error';
      setMessage({ kind: 'error', text: `Could not check the token: ${reason}` });
      log.error('ui.token_test_failed', 'Could not check the Lichess token', undefined, err);
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    explorer.setToken(null);
    setHasToken(false);
    setMessage({ kind: 'ok', text: 'The token was removed from this browser.' });
    log.info('ui.token_removed', 'Lichess token removed');
  };

  return (
    <section className="panel" aria-labelledby="token-heading">
      <h2 id="token-heading">Lichess token</h2>
      <p>
        To build opening lines, the app asks the Lichess opening explorer what players at your rating reply. The explorer
        only answers requests that carry a personal Lichess token.
      </p>
      <ul className="token-facts">
        <li>It is free. No permissions are needed: leave every box unchecked.</li>
        <li>It is stored only in this browser and sent only to Lichess.</li>
      </ul>
      <p>
        <a href={LICHESS_TOKEN_URL} target="_blank" rel="noreferrer">
          Create a token on Lichess
        </a>{' '}
        (opens in a new tab), then paste it here.
      </p>
      <p className={`token-status ${hasToken ? 'token-saved' : ''}`} data-testid="token-status">
        {hasToken ? '✓ A token is saved in this browser.' : 'No token saved yet.'}
      </p>
      <form onSubmit={onSubmit} className="connect-form token-form" noValidate>
        <div className="field">
          <label htmlFor="lichess-token">{hasToken ? 'Replace with a new token' : 'Personal access token'}</label>
          <input
            id="lichess-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="lip_…"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        <div className="button-row">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Testing…' : 'Test & save'}
          </button>
          {hasToken && (
            <button type="button" onClick={remove} disabled={busy}>
              Remove
            </button>
          )}
        </div>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'ok'}>
            {message.text}
          </p>
        )}
      </form>
    </section>
  );
}
