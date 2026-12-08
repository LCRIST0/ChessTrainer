import type { Site } from '@/core/types';
import { getLogger } from '@/log';

const log = getLogger('http');

export type FetchFn = typeof globalThis.fetch;
export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export const SITE_LABELS: Record<Site, string> = { lichess: 'Lichess', chesscom: 'Chess.com' };

/** Error with a message fit to show the user as-is. */
export class ImportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ImportError';
  }
}

export interface RetryPolicy {
  /** Total attempts, the first one included. */
  attempts: number;
  /** Wait before retry n is delaysMs[n - 1]; the last value repeats. */
  delaysMs: readonly number[];
  /** Random extra wait added to each delay, so parallel tabs do not retry in lockstep. */
  jitterMs: number;
  /** Cap on a server's Retry-After, so one header cannot stall a sync for minutes. */
  maxRetryAfterMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = {
  attempts: 3,
  delaysMs: [1000, 3000],
  jitterMs: 250,
  maxRetryAfterMs: 30_000,
};

/** Injectable side effects for request(); tests replace sleep/random/clock. */
export interface HttpOptions {
  sleep?: SleepFn;
  /** Returns [0, 1). */
  random?: () => number;
  isOnline?: () => boolean;
  /** Monotonic ms, for durations. */
  clock?: () => number;
  retry?: Partial<RetryPolicy>;
}

export interface HttpClient {
  readonly fetch: FetchFn;
  readonly sleep: SleepFn;
  readonly random: () => number;
  readonly isOnline: () => boolean;
  readonly clock: () => number;
  readonly retry: RetryPolicy;
}

export function createHttpClient(fetchFn: FetchFn, opts: HttpOptions = {}): HttpClient {
  return {
    fetch: fetchFn,
    sleep: opts.sleep ?? abortableSleep,
    random: opts.random ?? Math.random,
    isOnline: opts.isOnline ?? browserOnline,
    clock: opts.clock ?? (() => performance.now()),
    retry: { ...DEFAULT_RETRY, ...opts.retry },
  };
}

function browserOnline(): boolean {
  // Missing navigator (workers in old runtimes, Node) means we cannot tell: assume online.
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function abortReason(signal?: AbortSignal): unknown {
  return isAbortError(signal?.reason) ? signal?.reason : new DOMException('Aborted', 'AbortError');
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

export function isAbortError(err: unknown): boolean {
  // DOMException is not an Error subclass in every runtime; check the name only.
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

export interface RequestSpec {
  site: Site;
  url: string;
  init?: RequestInit;
  /** What the request is for, as a verb phrase: "load the archive list for lcrist0". */
  step: string;
  /** Set when a 404 means this account does not exist. */
  username?: string;
  /**
   * Level of the final http.failed entry. Callers that recover from the failure
   * (a cached answer) or log their own user-facing error pass 'warn'.
   */
  failureLevel?: 'error' | 'warn';
}

type Outcome =
  | { kind: 'rejected'; error: unknown }
  | { kind: 'status'; status: number; retryAfterMs?: number };

/**
 * Fetches with retries and logging. Resolves only with an ok response; every
 * failure becomes an ImportError naming the step. Aborts pass through as-is.
 *
 * Retried: rejected fetches (Chess.com archives sometimes answer without
 * Access-Control-Allow-Origin, which the browser reports as "Failed to fetch"),
 * 429 and 5xx. Never retried: other 4xx, which will not change on their own.
 */
export async function request(client: HttpClient, spec: RequestSpec): Promise<Response> {
  const { site, url, init = {} } = spec;
  const signal = init.signal ?? undefined;
  const label = SITE_LABELS[site];
  const policy = client.retry;
  const started = client.clock();

  for (let attempt = 1; ; attempt++) {
    throwIfAborted(signal);
    log.debug('http.request', `Requesting ${label} (attempt ${attempt}).`, { site, url, attempt });
    const sent = client.clock();
    let outcome: Outcome;
    try {
      const res = await client.fetch(url, init);
      log.debug('http.response', `${label} answered with HTTP ${res.status}.`, {
        site,
        url,
        status: res.status,
        ms: Math.round(client.clock() - sent),
        attempt,
      });
      if (res.ok) return res;
      outcome = { kind: 'status', status: res.status, retryAfterMs: retryAfterMs(res, policy) };
      discardBody(res);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      outcome = { kind: 'rejected', error: err };
    }

    const online = client.isOnline();
    const hint = failureHint(outcome, online);
    if (!isRetryable(outcome) || attempt >= policy.attempts) {
      const error = failureError(label, spec, outcome, hint, attempt);
      log[spec.failureLevel ?? 'error'](
        'http.failed',
        `${label}: could not ${spec.step}.`,
        { site, url, attempts: attempt, ms: Math.round(client.clock() - started), online, hint },
        error,
      );
      throw error;
    }

    const waitMs = backoffMs(policy, attempt, outcome, client.random);
    log.warn('http.retry', `${label} request failed (${hint}); retrying in ${waitMs} ms.`, {
      site,
      url,
      attempt,
      reason: hint,
      waitMs,
    });
    await client.sleep(waitMs, signal);
  }
}

function isRetryable(o: Outcome): boolean {
  return o.kind === 'rejected' || o.status === 429 || o.status >= 500;
}

/** Machine-readable cause for logs: what a developer greps for. */
function failureHint(o: Outcome, online: boolean): string {
  if (o.kind === 'status') return `http_${o.status}`;
  if (!online) return 'offline';
  // Browsers reject with a bare TypeError for both CORS blocks and dropped connections.
  return o.error instanceof TypeError ? 'cors_or_network' : 'network_error';
}

function failureError(label: string, spec: RequestSpec, o: Outcome, hint: string, attempts: number): ImportError {
  if (o.kind === 'status' && o.status === 404 && spec.username !== undefined) {
    return new ImportError(`${label}: user "${spec.username}" not found.`, 404);
  }
  const after = attempts > 1 ? ` after ${attempts} attempts` : '';
  if (o.kind === 'status') {
    const reason = o.status === 429 ? 'too many requests, HTTP 429' : `HTTP ${o.status}`;
    const advice = o.status === 429 ? ' Wait a minute and sync again.' : '';
    return new ImportError(`${label}: could not ${spec.step} (${reason})${after}.${advice}`, o.status);
  }
  const reason =
    hint === 'offline'
      ? 'you appear to be offline'
      : hint === 'cors_or_network'
        ? 'blocked by the browser or offline'
        : `network error: ${o.error instanceof Error ? o.error.message : String(o.error)}`;
  return new ImportError(`${label}: could not ${spec.step} (${reason})${after}.`, undefined, { cause: o.error });
}

function backoffMs(policy: RetryPolicy, attempt: number, o: Outcome, random: () => number): number {
  if (o.kind === 'status' && o.retryAfterMs !== undefined) return o.retryAfterMs;
  const base = policy.delaysMs[Math.min(attempt - 1, policy.delaysMs.length - 1)] ?? 0;
  return base + Math.round(random() * policy.jitterMs);
}

/**
 * Numeric Retry-After on a 429, capped. Cross-origin, browsers only expose it
 * when the server lists it in Access-Control-Expose-Headers; otherwise the
 * normal backoff applies.
 */
function retryAfterMs(res: Response, policy: RetryPolicy): number | undefined {
  if (res.status !== 429) return undefined;
  const raw = res.headers.get('Retry-After')?.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  return Math.min(Number(raw) * 1000, policy.maxRetryAfterMs);
}

/** Frees the connection of a response we will not read. */
function discardBody(res: Response): void {
  try {
    res.body?.cancel().catch(() => undefined);
  } catch {
    // A locked or already-consumed body needs no cleanup.
  }
}
