/**
 * How an agent proposes a line for the user's memory: a line of its own in the reply, with a mark in front. Any engine
 * that writes text can do that, so it needs no tool. Pure.
 *
 * Invariant: a line that DRAM cannot offer as it is stays in the text, so nothing that the agent said gets lost.
 */
export const MEMORY_MARK = '[memory]';
export const MAX_MEMORY_LINE = 500;

const MARKED = /^\s*(?:[-*]\s+)?\[memory\]\s*(.*)$/i;
const FENCE = /^\s*```/;
/** Marks that are not seen could make a line say something else than the user reads. */
const HIDDEN = /\p{C}/u;

export interface SplitReply {
  text: string;
  /** Each one once, in the words of the agent. */
  lines: string[];
}

export function splitMemory(reply: string): SplitReply {
  if (!reply.toLowerCase().includes(MEMORY_MARK)) return { text: reply, lines: [] };
  const lines = new Set<string>();
  let isCode = false;
  const rest = reply.split('\n').filter((row) => {
    if (FENCE.test(row)) isCode = !isCode;
    const line = isCode ? undefined : MARKED.exec(row.replace(/\r$/, ''))?.[1].trim();
    if (!line || line.length > MAX_MEMORY_LINE || HIDDEN.test(line)) return true;
    lines.add(line);
    return false;
  });
  return { text: rest.join('\n').trimEnd(), lines: [...lines] };
}
