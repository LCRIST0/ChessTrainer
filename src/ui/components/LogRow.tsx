import { memo } from 'react';
import type { LogEntry, LogErrorInfo } from '@/core/types';
import { errorChain, formatLogDateTime, formatLogTime } from '../lib/logs';

interface LogRowProps {
  entry: LogEntry;
  rowKey: string;
  expanded: boolean;
  onToggle: (rowKey: string) => void;
}

function ErrorDetails({ error }: { error: LogErrorInfo }) {
  const chain = errorChain(error);
  return (
    <div className="log-detail-block">
      <p className="log-detail-label">Error</p>
      <ol className="log-error-chain">
        {chain.map((e, i) => (
          <li key={i}>
            {i > 0 && <span className="muted">Caused by </span>}
            <strong>{e.name}</strong>: {e.message}
            {e.status !== undefined && <span className="muted"> (HTTP status {e.status})</span>}
            {e.stack && (
              <details>
                <summary>Stack trace</summary>
                <pre className="log-pre">{e.stack}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function LogRowImpl({ entry, rowKey, expanded, onToggle }: LogRowProps) {
  const detailsId = `log-details-${rowKey}`;
  const full = formatLogDateTime(entry.at);
  return (
    <li className={`log-row level-${entry.level}`}>
      <button
        type="button"
        className="log-row-summary"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => onToggle(rowKey)}
      >
        <span className="log-chevron" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
        <time className="log-time" dateTime={new Date(entry.at).toISOString()} title={full}>
          {formatLogTime(entry.at)}
        </time>
        <span className={`log-level log-level-${entry.level}`}>{entry.level}</span>
        <span className="log-scope">{entry.scope}</span>
        <span className="log-event">{entry.event}</span>
        <span className="log-message">{entry.message}</span>
      </button>
      <div id={detailsId} className="log-details" hidden={!expanded}>
        {expanded && (
          <>
            <dl className="log-meta">
              <div>
                <dt>Time</dt>
                <dd>{full}</dd>
              </div>
              <div>
                <dt>Session</dt>
                <dd>{entry.session}</dd>
              </div>
              {entry.id !== undefined && (
                <div>
                  <dt>Entry</dt>
                  <dd>#{entry.id}</dd>
                </div>
              )}
            </dl>
            {entry.data && (
              <div className="log-detail-block">
                <p className="log-detail-label">Data</p>
                <pre className="log-pre" data-testid="log-data">
                  {JSON.stringify(entry.data, null, 2)}
                </pre>
              </div>
            )}
            {entry.error && <ErrorDetails error={entry.error} />}
            {!entry.data && !entry.error && <p className="muted">No extra details.</p>}
          </>
        )}
      </div>
    </li>
  );
}

// Rows re-render only when their own entry or open state changes; the list can hold thousands.
export const LogRow = memo(LogRowImpl);
