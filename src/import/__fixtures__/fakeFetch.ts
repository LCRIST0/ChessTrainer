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
