// Test helpers: a fetch stand-in that serves fixtures, never the network.
import type { FetchFn } from '../http';

export interface FakeCall {
  url: string;
  init?: RequestInit;
}

/** Splits text into byte chunks at the given byte offsets (to cut lines/chars mid-way). */
export function byteChunks(text: string, cuts: number[]): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const points = [0, ...cuts.filter((c) => c > 0 && c < bytes.length).sort((a, b) => a - b), bytes.length];
  const out: Uint8Array[] = [];
  for (let i = 0; i < points.length - 1; i++) out.push(bytes.slice(points[i], points[i + 1]));
  return out;
}

export function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[i++];
      if (next) controller.enqueue(next);
      else controller.close();
    },
  });
}

/**
 * Routes URLs (matched by prefix of the path, query ignored unless given) to
 * responses. Unknown URLs get a 404, like the real APIs for unknown users.
 */
export function fakeFetch(routes: Record<string, () => Response>): { fetch: FetchFn; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const key = Object.keys(routes).find((k) => url === k || url.split('?')[0] === k);
    const route = key ? routes[key] : undefined;
    return route ? route() : new Response('not found', { status: 404 });
  };
  return { fetch: fetchFn, calls };
}

export function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** One scripted fetch outcome: a response, or an error to reject with. */
export type FetchStep = Response | Error | DOMException | (() => Response | Error | DOMException);

/**
 * Serves the given outcomes in order, one per call, whatever the URL; the last
 * one repeats. For retry tests.
 */
export function scriptedFetch(steps: FetchStep[]): { fetch: FetchFn; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    const out = typeof step === 'function' ? step() : step;
    if (out === undefined) throw new Error('scriptedFetch: no steps');
    // DOMException is not an Error subclass in jsdom, so test for Response instead.
    if (out instanceof Response) return out;
    throw out;
  };
  return { fetch: fetchFn, calls };
}

/** Sleep stand-in: records waits and resolves at once. */
export function instantSleep(): { sleep: (ms: number, signal?: AbortSignal) => Promise<void>; waits: number[] } {
  const waits: number[] = [];
  return {
    waits,
    sleep: async (ms, signal) => {
      waits.push(ms);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    },
  };
}
