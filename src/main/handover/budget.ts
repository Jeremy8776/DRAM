/** Keeps what a new agent is told within a size. Pure. */

/** What a brief may take, so that the new agent has most of its room left for the work. */
export const MAX_TOKENS = 16_000;

const USUAL_CHARS = /[\t\n\r\x20-\x7e]/g;

/**
 * shortcut: a guess, because every model counts in its own way. It counts other letters than English ones as a token
 * each, which is more than they are. Use the agent's own counter when ACP has one.
 */
export function tokensOf(text: string): number {
  const others = text.replace(USUAL_CHARS, '').length;
  return Math.ceil((text.length - others) / 4) + others;
}

const MARK = '[... cut by DRAM ...]';

/** The start or the end of a text that is too long. `room` is in tokens. */
export function cutText(text: string, room: number, keep: 'start' | 'end' = 'start'): { text: string; isCut: boolean } {
  if (tokensOf(text) <= room) return { text, isCut: false };
  const space = room - tokensOf(MARK) - 1;
  let length = Math.min(text.length, Math.max(0, space * 4));
  const part = () => (keep === 'start' ? text.slice(0, length) : text.slice(text.length - length));
  while (length > 0 && tokensOf(part()) > space) length = Math.floor(length * 0.9);
  // Never half of a letter that takes two places.
  const whole = part().replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '');
  return { text: keep === 'start' ? `${whole}\n${MARK}` : `${MARK}\n${whole}`, isCut: true };
}

export class Budget {
  private left: number;

  constructor(tokens: number) {
    this.left = tokens;
  }

  get room(): number {
    return Math.max(0, this.left);
  }

  /** False when it does not fit. Then nothing is taken. */
  take(text: string): boolean {
    // One more for the empty line that keeps it apart.
    const size = tokensOf(text) + 1;
    if (size > this.left) return false;
    this.left -= size;
    return true;
  }
}
