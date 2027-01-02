/**
 * Rebuilds a conversation from the updates that an agent replays when a saved session is loaded.
 *
 * Everything between two user messages goes through the same translation as a live turn, so it becomes one
 * reply with the same text and the same record of the work.
 */
import { randomUUID } from 'crypto';
import { withoutBrief } from '../../brain/chat-brief.js';
import { hasLasting, hasWork } from '../../../shared/message-parts.js';
import type { Reply } from './acp-record.js';
import { blockText, startTurn, translateUpdate } from './acp-translate.js';
import type { TranscriptMessage, TurnState } from './acp-translate.js';

/** A message for the history. The record of a reply that is only text would say the same twice. */
export const toMessage = (role: TranscriptMessage['role'], content: string, parts: TranscriptMessage['parts'] = [], runId = ''): TranscriptMessage =>
  ({ role, content, ...(hasWork(parts) ? { parts } : {}), ...(hasLasting(parts) ? { runId } : {}) });

const emptyTurn = (): TurnState => startTurn(`replay-${randomUUID()}`, '').turn;

export class Replay {
  private done: TranscriptMessage[] = [];
  private question: { text: string; messageId: string | null } | null = null;
  /** The one that grows now. */
  reply = emptyTurn();

  add(update: any): void {
    if (update?.sessionUpdate !== 'user_message_chunk') {
      this.reply = translateUpdate(this.reply, update).turn;
      return;
    }
    const text = blockText(update.content);
    if (!text) return;
    const messageId = update.messageId ?? null;
    const isAnswered = this.reply.text !== '' || this.reply.parts.length > 0;
    if (this.question && !isAnswered && this.question.messageId === messageId) {
      this.question.text += text;
      return;
    }
    this.done = this.messages;
    this.reply = emptyTurn();
    this.question = { text, messageId };
  }

  get replies(): Reply[] {
    return [...this.done, this.reply];
  }

  get messages(): TranscriptMessage[] {
    const { text, parts, runId } = this.reply;
    const asked = withoutBrief(this.question?.text ?? '');
    return [
      ...this.done,
      ...(asked ? [toMessage('user', asked)] : []),
      ...(text || hasWork(parts) ? [toMessage('assistant', text, parts, runId)] : [])
    ];
  }
}
