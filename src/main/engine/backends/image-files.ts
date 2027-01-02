/**
 * Keeps the images of a conversation as files, beside `chat-files.ts`: one folder for each chat.
 *
 * Invariants:
 * - The name of a file comes from its content, so the same image in a chat is kept once, and a name that DRAM
 *   did not make is refused before it can become part of a path.
 * - What happens to one chat happens in the order it was asked for, so a chat that is deleted stays deleted.
 * - An image goes when its chat is cleared or deleted, not before.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';

export interface ImageStore {
  /** Takes a data URL, and returns the name under which the image is kept. */
  keep(sessionKey: string, dataUrl: string): Promise<string>;
  /** The image as a data URL. */
  read(sessionKey: string, name: string): Promise<string>;
  /** Deletes every image of the chat. */
  forget(sessionKey: string): Promise<void>;
}

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', tif: 'image/tiff'
};
/** More than the largest image that the interface sends. */
const MAX_BYTES = 32 * 1024 * 1024;
const NAME = /^[0-9a-f]{32}\.([a-z]+)$/;

const hashOf = (content: string | Buffer) => createHash('sha256').update(content).digest('hex').slice(0, 32);

/** The key is text from the interface, so it never becomes part of a path itself. */
export const fileKeyOf = (sessionKey: string): string => hashOf(sessionKey);

const typeOf = (name: unknown): string | null => {
  const ending = typeof name === 'string' ? NAME.exec(name)?.[1] : undefined;
  return ending && Object.hasOwn(TYPES, ending) ? TYPES[ending] : null;
};

export const isImageName = (value: unknown): value is string => typeOf(value) !== null;

function readDataUrl(dataUrl: unknown): { ending: string; bytes: Buffer } {
  const text = typeof dataUrl === 'string' ? dataUrl : '';
  const [, type, comma] = /^data:([^;,]+)[^,]*;base64(,)/.exec(text.slice(0, 200)) ?? [];
  const ending = Object.keys(TYPES).find((each) => TYPES[each] === (type === 'image/jpg' ? 'image/jpeg' : type));
  if (!comma || !ending) throw new Error('DRAM cannot keep this kind of image.');
  const bytes = Buffer.from(text.slice(text.indexOf(',') + 1), 'base64');
  if (bytes.length === 0) throw new Error('This image is empty.');
  if (bytes.length > MAX_BYTES) throw new Error('This image is too large to keep.');
  return { ending, bytes };
}

export function createImageFiles(folder: string): ImageStore {
  const last = new Map<string, Promise<unknown>>();
  const folderOf = (sessionKey: string) => path.join(folder, fileKeyOf(sessionKey));

  function inTurn<Result>(home: string, act: () => Promise<Result>): Promise<Result> {
    const run = (last.get(home) ?? Promise.resolve()).catch(() => undefined).then(act);
    last.set(home, run);
    return run.finally(() => { if (last.get(home) === run) last.delete(home); });
  }

  return {
    async keep(sessionKey, dataUrl) {
      const { ending, bytes } = readDataUrl(dataUrl);
      const name = `${hashOf(bytes)}.${ending}`;
      const home = folderOf(sessionKey);
      const file = path.join(home, name);
      return inTurn(home, async () => {
        if (await fs.stat(file).catch(() => null)) return name;
        await fs.mkdir(home, { recursive: true });
        await fs.writeFile(`${file}.tmp`, bytes);
        await fs.rename(`${file}.tmp`, file);
        return name;
      });
    },

    async read(sessionKey, name) {
      const type = typeOf(name);
      if (!type) throw new Error('This is not the name of a saved image.');
      const bytes = await fs.readFile(path.join(folderOf(sessionKey), name));
      return `data:${type};base64,${bytes.toString('base64')}`;
    },

    async forget(sessionKey) {
      const home = folderOf(sessionKey);
      await inTurn(home, () => fs.rm(home, { recursive: true, force: true }));
    }
  };
}
