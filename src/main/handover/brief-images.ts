/**
 * Picks the images that go along with a brief: the newest ones of the messages that are in it.
 *
 * Invariant: what comes out fits in one message, beside the longest brief.
 */
import type { ImageStore } from '../engine/backends/image-files.js';

/** An image that DRAM keeps, in the chat in which it was sent. */
export interface KeptImage {
  chatId: string;
  name: string;
}

/** As many as the user can attach to a message. */
export const MAX_IMAGES = 6;
/** A message to an engine holds 5 MB at most (ipc-bridge.ts). The rest is for the text, which the user can make longer. */
export const MAX_LETTERS = 4_200_000;

/** As data URLs, the oldest first. One that is too large, or that DRAM does not have any more, is passed over. */
export async function readNewest(kept: KeptImage[], images: Pick<ImageStore, 'read'>): Promise<string[]> {
  const found: string[] = [];
  let room = MAX_LETTERS;
  for (const { chatId, name } of [...kept].reverse()) {
    if (found.length === MAX_IMAGES) break;
    const image = await images.read(chatId, name).catch(() => null);
    if (image === null || image.length > room) continue;
    room -= image.length;
    found.unshift(image);
  }
  return found;
}
