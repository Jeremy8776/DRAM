/**
 * Takes out of OpenClaw's saved messages what OpenClaw itself wrote around the words, before they go on screen.
 *
 * Invariant: only the copy for the screen changes. OpenClaw keeps its own history as it is.
 */

/** What can stand before the user's words, one or more times, in any order. */
const ADDED = [
  // System: [2026-02-20 18:42:53 GMT] WhatsApp gateway connected.
  /^\s*System: \[\d{4}-\d\d-\d\d[^\]\n]*\][^\n]*(?:\n|$)/,
  // Conversation info (untrusted metadata): and a block of JSON
  /^\s*[A-Z][^\n]{0,60} \(untrusted[^)\n]*\):\n```json\n[\s\S]*?\n```\s*/,
  // [Fri 2026-02-20 18:39 GMT]
  /^\s*\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{4}-\d\d-\d\d \d\d:\d\d[^\]\n]*\] ?/,
];

/** An answer that only OpenClaw reads: "nothing to say". */
const SILENT = /^\s*(?:NO_REPLY|HEARTBEAT_OK)\s*$/;

export function wordsOfUser(text: string): string {
  let words = text;
  for (let before = ''; before !== words;) {
    before = words;
    for (const added of ADDED) words = words.replace(added, '');
  }
  return words;
}

const wordsOfAgent = (text: string) => (SILENT.test(text) ? '' : text.replace(/^\s*\[\[reply_to[^\]\n]*\]\]\s*/, ''));

/** An answer that did not come. OpenClaw saves one for each try, without words. */
const reasonOf = (message: any): string => (message?.role === 'assistant' && message.stopReason === 'error' && typeof message.errorMessage === 'string' ? message.errorMessage.trim() : '');

/** Only the last try counts, and none when an answer came after all. */
const isLastTry = (messages: any[], at: number): boolean => {
  const next = messages.slice(at + 1).find(({ role }) => role === 'user' || role === 'assistant');
  return next?.role !== 'assistant';
};

/** `payload` is the answer to `chat.history`. */
export function cleanHistory(payload: any): any {
  if (!Array.isArray(payload?.messages)) return payload;
  const messages = payload.messages.flatMap((message: any, at: number) => {
    const reason = reasonOf(message);
    if (reason && !(Array.isArray(message.content) && message.content.some((part: any) => part?.text?.trim()))) {
      return isLastTry(payload.messages, at) ? [{ role: 'assistant', content: reason, failed: true }] : [];
    }
    const clean = { user: wordsOfUser, assistant: wordsOfAgent }[message?.role as string];
    if (!clean) return [message];
    if (typeof message.content === 'string') {
      const content = clean(message.content);
      return content.trim() ? [{ ...message, content }] : [];
    }
    if (!Array.isArray(message.content)) return [message];
    const first = message.content.findIndex((part: any) => typeof part?.text === 'string');
    if (first < 0) return [message];
    const text = clean(message.content[first].text);
    // Without words, the part goes. What is left can be a picture.
    const content = message.content.flatMap((part: any, at: number) => (at !== first ? [part] : text.trim() ? [{ ...part, text }] : []));
    return content.length > 0 ? [{ ...message, content }] : [];
  });
  return { ...payload, messages };
}
