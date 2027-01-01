/**
 * What an agent may do in a review chat: every request to change a file is refused, without asking the user.
 *
 * shortcut: an agent that does not ask cannot be held back. So a review works in a separate copy of the project unless
 * the user says otherwise, and DRAM looks at the folder after each turn and says if it changed (renderer/modules/changes.ts).
 */
import type { PermissionQuestion } from '../engine/backends/acp-permission.js';

type Question = PermissionQuestion & { sessionKey: string };
type Ask = (question: Question, signal: AbortSignal) => Promise<string | null>;

const NOTE = 'This is a review chat. DRAM refuses every edit, but a command can change files too, so look before you allow it.';

export function withReviewRules(ask: Ask, { isReview, tell }: { isReview(chatId: string): boolean; tell(chatId: string, text: string): void }): Ask {
  return async (question, signal) => {
    if (!question.effect || question.effect === 'reads' || !isReview(question.sessionKey)) return ask(question, signal);
    if (question.effect === 'edits') {
      tell(question.sessionKey, `This is a review chat, so DRAM refused an edit. ${question.message}`);
      return null;
    }
    return ask({ ...question, message: `${question.message}\n${NOTE}` }, signal);
  };
}
