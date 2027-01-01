/**
 * Gets one file from the internet and keeps it only when it is the right one.
 *
 * Invariant: a file that does not match its checksum, or is not complete, ends in an error. The caller puts files
 * together in a draft folder and deletes that folder after any error.
 */
import { createHash } from 'crypto';
import { once } from 'events';
import { createWriteStream } from 'fs';
import fs from 'fs/promises';
import { finished } from 'stream/promises';
import { setTimeout as sleep } from 'timers/promises';

const MAX_BYTES = 1024 ** 3;
const PROGRESS_MS = 250;

export interface DownloadDeps {
  signal: AbortSignal;
  onProgress(received: number, total: number | null): void;
  fetch?: typeof fetch;
}

export async function downloadChecked(url: string, sha256: string | undefined, file: string, { signal, onProgress, fetch: fetchFile = fetch }: DownloadDeps): Promise<void> {
  const response = await fetchFile(url, { signal });
  if (!response.ok || !response.body) throw new Error(`The download was refused (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || null;
  const hash = createHash('sha256');
  const output = createWriteStream(file);
  // `finished` below reports it. Without a listener, a full disk would end DRAM.
  output.on('error', () => undefined);
  let received = 0;
  let shownAt = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.byteLength;
      if (received > MAX_BYTES) throw new Error('The download is too large to be right.');
      hash.update(chunk);
      if (!output.write(chunk)) await once(output, 'drain');
      if (Date.now() - shownAt < PROGRESS_MS) continue;
      shownAt = Date.now();
      onProgress(received, total);
    }
  } finally {
    output.end();
    await finished(output);
  }
  onProgress(received, total);
  if (hash.digest('hex') !== sha256) {
    throw new Error('The download does not match its published checksum, so DRAM deleted it. Nothing was installed.');
  }
}

/** Renames a folder that was just filled. Windows refuses while a virus scanner still reads the new files in it. */
export async function moveIntoPlace(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      if (process.platform !== 'win32' || tries === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await sleep(250);
    }
  }
}
