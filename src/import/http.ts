export type FetchFn = typeof globalThis.fetch;

/** Error with a message fit to show the user as-is. */
export class ImportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

export function httpError(siteLabel: string, username: string, status: number): ImportError {
  if (status === 404) return new ImportError(`${siteLabel}: user "${username}" not found.`, status);
  if (status === 429) {
    return new ImportError(`${siteLabel}: too many requests. Wait a minute and sync again.`, status);
  }
  return new ImportError(`${siteLabel}: request failed (HTTP ${status}).`, status);
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw isAbortError(signal.reason) ? signal.reason : new DOMException('Aborted', 'AbortError');
  }
}

export function isAbortError(err: unknown): boolean {
  // DOMException is not an Error subclass in every runtime; check the name only.
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

/** Wraps network failures (fetch rejects) in a readable message; aborts pass through. */
export async function request(
  fetchFn: FetchFn,
  siteLabel: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (err) {
    if (isAbortError(err) || init.signal?.aborted) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ImportError(`${siteLabel}: network error (${detail}).`);
  }
}
