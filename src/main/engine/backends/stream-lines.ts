/**
 * Yields complete, non-empty lines from a fetch body.
 * Network chunks split lines and multi-byte characters anywhere, so both are buffered here.
 */
export async function* streamLines(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) yield line.trim();
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer.trim();
}
