// Pure helpers for the activity log: filter <-> URL, matching, formatting.

import type { LogQuery } from '@/core/contracts';
import type { LogEntry, LogErrorInfo, LogLevel, LogScope, Site } from '@/core/types';

export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** Debug is per-step noise; hidden until asked for. */
export const DEFAULT_LOG_LEVELS: readonly LogLevel[] = ['info', 'warn', 'error'];

/** Page size for the log list and for "Load more". */
export const LOG_PAGE_SIZE = 500;

// A Record keyed by LogScope makes the compiler flag any scope added to core
// but missing here, so the scope filter never silently drops one.
const SCOPE_RECORD: Record<LogScope, true> = {
  app: true,
  sync: true,
  http: true,
  'import.lichess': true,
  'import.chesscom': true,
  openings: true,
  storage: true,
  engine: true,
  analyzer: true,
  queue: true,
  ui: true,
};
export const LOG_SCOPES = Object.keys(SCOPE_RECORD) as LogScope[];

export interface LogFilters {
  levels: LogLevel[];
  /** Empty means every scope. */
  scopes: LogScope[];
  text: string;
  sessionOnly: boolean;
}

export const DEFAULT_LOG_FILTERS: LogFilters = {
  levels: [...DEFAULT_LOG_LEVELS],
  scopes: [],
  text: '',
  sessionOnly: true,
};

const isLevel = (v: string): v is LogLevel => (LOG_LEVELS as readonly string[]).includes(v);
const isScope = (v: string): v is LogScope => v in SCOPE_RECORD;

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Reads filters from a URL query string. Unknown values are ignored. */
export function parseLogFilters(search: string): LogFilters {
  const params = new URLSearchParams(search);
  const level = params.get('level');
  const scope = params.get('scope');
  // Canonical order keeps the URL stable however the levels were toggled.
  const levels =
    level === null ? [...DEFAULT_LOG_LEVELS] : LOG_LEVELS.filter((l) => splitList(level).filter(isLevel).includes(l));
  const scopes = scope === null || scope === 'all' ? [] : LOG_SCOPES.filter((s) => splitList(scope).filter(isScope).includes(s));
  return {
    levels,
    scopes,
    text: params.get('q') ?? '',
    sessionOnly: params.get('session') !== 'all',
  };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// Commas stay literal so shared links read like ?level=warn,error.
const encode = (v: string) => encodeURIComponent(v).replace(/%2C/gi, ',');

/** Writes filters as a query string ('' when everything is default). */
export function serializeLogFilters(f: LogFilters): string {
  const parts: string[] = [];
  const levels = LOG_LEVELS.filter((l) => f.levels.includes(l));
  if (!sameList(levels, DEFAULT_LOG_LEVELS)) parts.push(`level=${encode(levels.join(','))}`);
  if (f.scopes.length > 0) parts.push(`scope=${encode(f.scopes.join(','))}`);
  if (f.text) parts.push(`q=${encode(f.text)}`);
  if (!f.sessionOnly) parts.push('session=all');
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export function toLogQuery(f: LogFilters, sessionId: string, limit = LOG_PAGE_SIZE): LogQuery {
  const q: LogQuery = { levels: [...f.levels], limit };
  if (f.scopes.length > 0) q.scopes = [...f.scopes];
  const text = f.text.trim();
  if (text) q.text = text;
  if (f.sessionOnly) q.session = sessionId;
  return q;
}

/**
 * Same semantics as the persistent store's query, so live entries are
 * filtered exactly like loaded ones. An explicit empty `levels` matches nothing
 * here because the UI uses it for "every level unchecked".
 */
export function matchesLogQuery(e: LogEntry, q: LogQuery, emptyLevelsMatchNothing = false): boolean {
  if (q.session && e.session !== q.session) return false;
  if (q.since !== undefined && e.at < q.since) return false;
  if (q.levels) {
    if (q.levels.length === 0) {
      if (emptyLevelsMatchNothing) return false;
    } else if (!q.levels.includes(e.level)) return false;
  }
  if (q.scopes && q.scopes.length > 0 && !q.scopes.includes(e.scope)) return false;
  const text = q.text?.trim().toLowerCase();
  if (text) {
    const hay = `${e.event} ${e.message} ${e.data ? JSON.stringify(e.data) : ''} ${e.error ? e.error.message : ''}`;
    if (!hay.toLowerCase().includes(text)) return false;
  }
  return true;
}

/** The error followed by its causes, outermost first. */
export function errorChain(error: LogErrorInfo | undefined): LogErrorInfo[] {
  const chain: LogErrorInfo[] = [];
  for (let e = error; e && chain.length < 10; e = e.cause) chain.push(e);
  return chain;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Local wall-clock time, HH:MM:SS.mmm. */
export function formatLogTime(at: number): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Full local date and time, for tooltips and the expanded row. */
export function formatLogDateTime(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${formatLogTime(at)}`;
}

/** chesstrainer-log-YYYYMMDD-HHMM.json, in local time. */
export function logExportFileName(at: number): string {
  const d = new Date(at);
  return `chesstrainer-log-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

/** Deep link from a failed site sync to its warnings and errors in this session. */
export function siteLogLink(site: Site): string {
  // sync.* and http.* carry the site in their data, so include those scopes too.
  return `/log?scope=import.${site},sync,http&level=warn,error`;
}

/** Entry count from an exportJson() report; tolerates other shapes. */
export function exportedCount(json: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === 'object') {
      const { count, entries } = parsed as { count?: unknown; entries?: unknown };
      if (typeof count === 'number') return count;
      if (Array.isArray(entries)) return entries.length;
    }
  } catch {
    // Not JSON: nothing to count.
  }
  return undefined;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
