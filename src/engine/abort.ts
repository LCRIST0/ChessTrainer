/** Same shape fetch() uses on abort, so callers can test `err.name === 'AbortError'` uniformly. */
export function abortError(message = 'Aborted'): Error {
  return new DOMException(message, 'AbortError');
}

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}
