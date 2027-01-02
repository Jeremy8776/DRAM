/** What a new agent reads about the images of the chat before, at a hand-over. Main writes it, and the interface changes it. Pure. */
/** What a message shows in place of an image when there are no words with it. */
export const IMAGE_MARK = '[image]';

const BEFORE = 'The user sent images in the chat before.';

/** `attached` is how many of them go along. */
export function imageWords(attached: number): string {
  if (attached === 0) return `${BEFORE} You cannot see them.`;
  return `${BEFORE} ${attached === 1 ? '1 of them is' : `${attached} of them, the oldest first, are`} attached to this message.`;
}

/** After the user ticks or unticks some of the `total` images. A text from which the user took this line stays as it is. */
export function withImageWords(text: string, total: number, attached: number): string {
  const now = Array.from({ length: total + 1 }, (_, count) => imageWords(count)).find((words) => text.includes(words));
  return now ? text.replace(now, imageWords(attached)) : text;
}
