import { readNdjson } from './ndjson';
import { byteChunks, streamOf } from './__fixtures__/fakeFetch';

async function collect(stream: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const out: unknown[] = [];
  for await (const v of readNdjson(stream, signal)) out.push(v);
  return out;
}

describe('readNdjson', () => {
  const text = '{"a":1}\n{"name":"Jürgen"}\n\n{"c":[1,2]}\n';

  it('parses one value per line and skips blank keep-alive lines', async () => {
    expect(await collect(streamOf(byteChunks(text, [])))).toEqual([
      { a: 1 },
      { name: 'Jürgen' },
      { c: [1, 2] },
    ]);
  });

  it('handles chunk boundaries mid-line and inside a multi-byte character', async () => {
    const bytes = new TextEncoder().encode(text);
    const uIndex = bytes.findIndex((b) => b === 0xc3); // first byte of "ü"
    // Cut at every single byte, plus explicitly inside "ü".
    const everyByte = Array.from({ length: bytes.length }, (_, i) => i);
    expect(await collect(streamOf(byteChunks(text, everyByte)))).toHaveLength(3);
    const values = await collect(streamOf(byteChunks(text, [3, uIndex + 1, 20])));
    expect(values).toEqual([{ a: 1 }, { name: 'Jürgen' }, { c: [1, 2] }]);
  });

  it('parses a trailing line without a final newline', async () => {
    const values = await collect(streamOf(byteChunks('{"a":1}\n{"b":2}', [10])));
    expect(values).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('yields values before the stream ends', async () => {
    let push!: (s: string) => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (s) => controller.enqueue(new TextEncoder().encode(s));
      },
    });
    const it = readNdjson(stream);
    push('{"first":true}\n{"sec');
    expect((await it.next()).value).toEqual({ first: true });
    await it.return(undefined);
  });

  it('stops when the signal aborts', async () => {
    const ctrl = new AbortController();
    const chunks = byteChunks(text, [8, 26]);
    const stream = streamOf(chunks);
    const seen: unknown[] = [];
    await expect(
      (async () => {
        for await (const v of readNdjson(stream, ctrl.signal)) {
          seen.push(v);
          ctrl.abort();
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toHaveLength(1);
  });
});
