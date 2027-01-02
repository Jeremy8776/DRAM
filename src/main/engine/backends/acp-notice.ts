/**
 * Reads a notice: something the agent's program tells the user that is not part of the conversation, such as a tool
 * server that did not start. It can come at any time, and it changes nothing. Pure.
 * https://agentclientprotocol.com/protocol/v1/prompt-turn#session-notices
 */
import type { Notice } from '../../../shared/types/message-parts.js';
import { shownText } from './acp-registry-format.js';
import type { ChatFrame } from './acp-translate.js';

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 2000;

/** `from` is who says it, because DRAM has remarks of its own. An empty list when there is nothing to show. */
export function noticeFrames(sessionKey: string, from: string, { severity, title, description }: any): ChatFrame[] {
  const notice: Notice = {
    from,
    severity: shownText(severity, 50),
    title: shownText(title, MAX_TITLE).replace(/\s+/g, ' '),
    description: shownText(description, MAX_DESCRIPTION)
  };
  return notice.title ? [{ type: 'event', event: 'agent', payload: { sessionKey, stream: 'notice', data: notice } }] : [];
}
