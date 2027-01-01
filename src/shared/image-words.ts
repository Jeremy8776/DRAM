/** What a new agent reads about the images of the chat before, at a hand-over. Main writes it, and the interface changes it. Pure. */
const BEFORE = 'The user sent images in the chat before.';

/** `attached` is how many of them go along. */
export function imageWords(attached: number): string {
  if (attached === 0) return `${BEFORE} You cannot see them.`;
  return `${BEFORE} ${attached === 1 ? '1 of them is' : `${attached} of them, the oldest first, are`} attached to this message.`;
}

/** After the user ticks or unticks the images. A text from which the user took this line stays as it is. */
export const withImageWords = (text: string, count: number, isOn: boolean): string =>
  text.replace(imageWords(isOn ? 0 : count), imageWords(isOn ? count : 0));
