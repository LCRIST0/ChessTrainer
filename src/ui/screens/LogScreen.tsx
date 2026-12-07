import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { LogQuery } from '@/core/contracts';
import type { LogEntry, LogLevel, LogScope } from '@/core/types';
import { getLogger } from '@/log';
import { useServices } from '../services';
import { LogRow } from '../components/LogRow';
import {
  LOG_LEVELS,
  LOG_PAGE_SIZE,
  LOG_SCOPES,
  exportedCount,
  logExportFileName,
  matchesLogQuery,
  parseLogFilters,
  plural,
  serializeLogFilters,
  toLogQuery,
  type LogFilters,
} from '../lib/logs';

const log = getLogger('ui');
const SEARCH_DEBOUNCE_MS = 200;

interface Row {
  key: string;
  entry: LogEntry;
}

/** Identity for entries that may arrive live (no id yet) and again from storage. */
const signature = (e: LogEntry) => `${e.session}|${e.at}|${e.scope}|${e.event}|${e.message}`;

function useLogFilters(): [LogFilters, (patch: Partial<LogFilters>) => void, string] {
  const location = useLocation();
  const navigate = useNavigate();
  const filters = useMemo(() => parseLogFilters(location.search), [location.search]);
  const latest = useRef(filters);
  latest.current = filters;
  const update = useCallback(
    (patch: Partial<LogFilters>) => {
      // Filter changes replace the history entry so Back leaves the log screen.
      navigate({ search: serializeLogFilters({ ...latest.current, ...patch }) }, { replace: true });
    },
    [navigate],
  );
  return [filters, update, location.search];
}

export function LogScreen() {
  const { logs } = useServices();
  const [filters, updateFilters, search] = useLogFilters();

  // Page size resets whenever the filters change, without an extra render pass.
  const [page, setPage] = useState({ search, limit: LOG_PAGE_SIZE });
  const limit = page.search === search ? page.limit : LOG_PAGE_SIZE;
  const query = useMemo(() => toLogQuery(filters, logs.sessionId, limit), [filters, logs.sessionId, limit]);

  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [totalCapped, setTotalCapped] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [reloadTick, setReloadTick] = useState(0);
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [confirmingClear, setConfirmingClear] = useState(false);
  const cancelClearRef = useRef<HTMLButtonElement>(null);
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const confirmWasOpen = useRef(false);

  const liveKey = useRef(0);
  const toRow = useCallback((entry: LogEntry): Row => {
    const key = entry.id !== undefined ? `id${entry.id}` : `live${++liveKey.current}`;
    return { key, entry };
  }, []);

  // Refs let the single live subscription see current state without resubscribing.
  const queryRef = useRef<LogQuery>(query);
  queryRef.current = query;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const loadingRef = useRef(true);
  const arrivedDuringLoad = useRef<LogEntry[]>([]);

  const applyLive = useCallback(
    (entry: LogEntry) => {
      const q = queryRef.current;
      if (!matchesLogQuery(entry, { session: q.session })) return;
      setTotal((t) => t + 1);
      if (matchesLogQuery(entry, q, true)) setRows((prev) => [toRow(entry), ...prev]);
    },
    [toRow],
  );

  useEffect(() => {
    let cancelled = false;
    loadingRef.current = true;
    arrivedDuringLoad.current = [];
    setLoading(true);
    // An unchecked-everything level filter means "nothing", which the store reads as "everything".
    const listQuery = query.levels?.length === 0 ? undefined : query;
    void Promise.all([
      listQuery ? logs.query(listQuery) : Promise.resolve([]),
      logs.query({ session: query.session, limit: query.limit }),
    ])
      .then(([found, all]) => {
        if (cancelled) return;
        loadingRef.current = false;
        const known = new Set(all.map(signature));
        const shown = new Set(found.map(signature));
        // Entries logged while the query ran may be missing from its result.
        const late = arrivedDuringLoad.current.filter((e) => !known.has(signature(e)));
        const lateShown = late.filter((e) => !shown.has(signature(e)) && matchesLogQuery(e, query, true));
        setRows([...lateShown.reverse(), ...found].map(toRow));
        setTotal(all.length + late.length);
        setTotalCapped(all.length >= (query.limit ?? LOG_PAGE_SIZE));
        setHasMore(found.length >= (query.limit ?? LOG_PAGE_SIZE));
        setLoadError(undefined);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        loadingRef.current = false;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [logs, query, reloadTick, toRow]);

  useEffect(
    () =>
      logs.subscribe((entry) => {
        if (pausedRef.current) return;
        if (loadingRef.current) arrivedDuringLoad.current.push(entry);
        else applyLive(entry);
      }),
    [logs, applyLive],
  );

  // ---- search box: local state, debounced into the URL ----
  const [text, setText] = useState(filters.text);
  const urlText = filters.text;
  useEffect(() => setText(urlText), [urlText]);
  useEffect(() => {
    if (text === urlText) return;
    const t = setTimeout(() => updateFilters({ text }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, urlText, updateFilters]);

  // Keep keyboard focus on the control that replaced the one just pressed.
  useEffect(() => {
    if (confirmingClear) cancelClearRef.current?.focus();
    else if (confirmWasOpen.current) clearButtonRef.current?.focus();
    confirmWasOpen.current = confirmingClear;
  }, [confirmingClear]);

  const toggleLevel = (level: LogLevel) => (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked ? [...filters.levels, level] : filters.levels.filter((l) => l !== level);
    updateFilters({ levels: LOG_LEVELS.filter((l) => next.includes(l)) });
  };

  const onToggleRow = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const togglePaused = () => {
    if (paused) setReloadTick((t) => t + 1); // catch up on what was skipped
    setPaused(!paused);
  };

  // Exports keep every level and scope: debug steps around an error are the useful part of a report.
  const exportQuery = (): LogQuery => (filters.sessionOnly ? { session: logs.sessionId } : {});

  const download = async () => {
    try {
      const json = await logs.exportJson(exportQuery());
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = logExportFileName(Date.now());
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const count = exportedCount(json);
      log.info('ui.log_downloaded', 'Log downloaded', { count });
      setNotice({ text: count === undefined ? 'Log downloaded.' : `Log downloaded (${plural(count, 'entry', 'entries')}).` });
    } catch (err) {
      setNotice({ text: `Could not download the log: ${err instanceof Error ? err.message : String(err)}`, error: true });
    }
  };

  const copy = async () => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) {
      setNotice({ text: 'Copying is not available in this browser. Use "Download log" instead.', error: true });
      return;
    }
    try {
      const json = await logs.exportJson(exportQuery());
      await clipboard.writeText(json);
      const count = exportedCount(json);
      log.info('ui.log_copied', 'Log copied to the clipboard', { count });
      setNotice({ text: count === undefined ? 'Log copied.' : `Log copied (${plural(count, 'entry', 'entries')}).` });
    } catch {
      setNotice({ text: 'The browser blocked the clipboard. Use "Download log" instead.', error: true });
    }
  };

  const clear = async () => {
    setConfirmingClear(false);
    try {
      await logs.clear();
      setExpanded(new Set());
      log.info('ui.log_cleared', 'Log cleared');
      setNotice({ text: 'Log cleared.' });
    } catch (err) {
      setNotice({ text: `Could not clear the log: ${err instanceof Error ? err.message : String(err)}`, error: true });
    }
    setReloadTick((t) => t + 1);
  };

  const scopeValue = filters.scopes.length === 0 ? 'all' : filters.scopes.join(',');
  const customScope = filters.scopes.length > 1;
  const where = filters.sessionOnly ? 'in this session' : 'in all sessions';

  return (
    <section aria-labelledby="log-heading" className="stack">
      <div className="games-header">
        <h1 id="log-heading">Activity log</h1>
        <p className="muted">What the app did, step by step. Send the download to us when something fails.</p>
      </div>

      <div className="panel log-controls">
        <div className="filters log-filters" role="group" aria-label="Filters">
          <fieldset className="log-levels">
            <legend>Levels</legend>
            {LOG_LEVELS.map((level) => (
              <label key={level} className={`log-level-toggle log-level-${level}`}>
                <input type="checkbox" checked={filters.levels.includes(level)} onChange={toggleLevel(level)} />
                {level}
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label htmlFor="log-scope">Scope</label>
            <select
              id="log-scope"
              value={scopeValue}
              onChange={(e) =>
                updateFilters({ scopes: e.target.value === 'all' ? [] : (e.target.value.split(',') as LogScope[]) })
              }
            >
              <option value="all">All scopes</option>
              {customScope && <option value={scopeValue}>{filters.scopes.join(' + ')}</option>}
              {LOG_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="field log-search">
            <label htmlFor="log-search">Search</label>
            <input
              id="log-search"
              type="search"
              placeholder="event, message, URL…"
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <label className="log-session">
            <input
              type="checkbox"
              checked={filters.sessionOnly}
              onChange={(e) => updateFilters({ sessionOnly: e.target.checked })}
            />
            This session only
          </label>
        </div>

        <div className="log-actions">
          <button type="button" aria-pressed={paused} onClick={togglePaused}>
            {paused ? 'Resume live' : 'Pause live'}
          </button>
          <button type="button" className="primary" onClick={() => void download()}>
            Download log
          </button>
          <button type="button" onClick={() => void copy()}>
            Copy
          </button>
          {confirmingClear ? (
            <span
              className="log-confirm"
              role="group"
              aria-label="Confirm clearing the log"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setConfirmingClear(false);
              }}
            >
              <span>Delete every saved entry, from all sessions?</span>
              <button type="button" className="danger" onClick={() => void clear()}>
                Delete log
              </button>
              <button type="button" ref={cancelClearRef} onClick={() => setConfirmingClear(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" ref={clearButtonRef} onClick={() => setConfirmingClear(true)}>
              Clear
            </button>
          )}
        </div>
        <p className="note">
          Download and Copy include every level and scope {filters.sessionOnly ? 'of this session' : 'of all sessions'}.
        </p>
        <p role="status" className={notice?.error ? 'log-notice error' : 'log-notice'}>
          {notice?.text}
        </p>
      </div>

      <p className="muted log-count">
        {loading
          ? 'Loading…'
          : `Showing ${rows.length} of ${totalCapped ? `${total}+` : total} ${
              total === 1 && !totalCapped ? 'entry' : 'entries'
            } ${where}.`}
        {paused && ' Live updates paused.'}
      </p>

      {loadError ? (
        <p role="alert" className="panel error">
          Could not read the log: {loadError}
        </p>
      ) : !loading && rows.length === 0 ? (
        <div className="panel empty">
          {total === 0 ? (
            <p>No log entries {where} yet. They appear here as you sync and analyze games.</p>
          ) : (
            <>
              <p>No entries match these filters.</p>
              <button type="button" onClick={() => updateFilters({ levels: [...LOG_LEVELS], scopes: [], text: '' })}>
                Show all levels and scopes
              </button>
            </>
          )}
        </div>
      ) : (
        <ol className="log-list" aria-label="Log entries, newest first">
          {rows.map((r) => (
            <LogRow key={r.key} rowKey={r.key} entry={r.entry} expanded={expanded.has(r.key)} onToggle={onToggleRow} />
          ))}
        </ol>
      )}

      {hasMore && !loading && (
        <button type="button" className="log-more" onClick={() => setPage({ search, limit: limit + LOG_PAGE_SIZE })}>
          Load {LOG_PAGE_SIZE} more
        </button>
      )}
    </section>
  );
}
