/**
 * Brings an agent's permission requests to the user, and the user's answers back.
 *
 * Invariants:
 * - The answer is "no" unless the user says yes while the work that asks still goes on.
 * - A question belongs to the session that asked, and says so when that is a subagent. Stopping another session does
 *   not answer it.
 */
import type { OpeningDeps } from './acp-opening.js';
import { permissionOutcome, permissionQuestion } from './acp-permission.js';
import type { ToolCall } from './acp-translate.js';
import { mergeToolCall } from './acp-translate.js';

/** The session that asks: a chat's own, or one of its subagents. */
export interface Asker {
  /** The chat in which the user sees the question. */
  sessionKey: string;
  /** Who asks, for the user. */
  name: string;
  /** Where it works, when that is not the folder of the chat. */
  folder?: string;
  tools: Record<string, ToolCall>;
  questions: Set<AbortController>;
}

const CANCELLED = { outcome: { outcome: 'cancelled' } };

export const dropQuestions = (questions: Set<AbortController>): void => {
  for (const controller of questions) controller.abort();
};

/** `asker` is null when nobody may ask now. */
export async function askPermission(asker: Asker | null, params: any, signal: AbortSignal, { askUser, debugLog }: Pick<OpeningDeps, 'askUser' | 'debugLog'>): Promise<any> {
  if (!asker) return CANCELLED;
  const { sessionKey, name, folder, tools, questions } = asker;
  const options = Array.isArray(params?.options) ? params.options : [];
  const question = permissionQuestion(name, mergeToolCall(tools[params?.toolCall?.toolCallId], params?.toolCall), options, folder);
  if (!question) return permissionOutcome(null, options);

  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  questions.add(controller);
  try {
    const choice = await askUser({ ...question, sessionKey }, controller.signal).catch((err) => {
      debugLog('[ACP] No answer to a permission request, so it was refused:', err.message);
      return null;
    });
    return controller.signal.aborted ? CANCELLED : permissionOutcome(choice, options);
  } finally {
    questions.delete(controller);
  }
}
