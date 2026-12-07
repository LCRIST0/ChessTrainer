import { throwIfAborted } from './http';

/**
 * Yields one parsed JSON value per line of an NDJSON byte stream, as soon as
 * each line is complete, so callers can show progress during long exports.
 * Blank lines (Lichess sends them as keep-alives) are skipped.
 */
export async function* readNdjson(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      // stream: true keeps a multi-byte UTF-8 character split across chunks intact.
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) yield JSON.parse(line);
        nl = buffer.indexOf('\n');
      }
      if (done) break;
    }
    const tail = buffer.trim();
    if (tail) yield JSON.parse(tail);
  } finally {
    // Stops the download when the consumer bails out early (abort or error).
    reader.cancel().catch(() => undefined);
  }
}
