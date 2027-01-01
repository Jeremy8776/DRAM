/**
 * What the interface is told about each chat of an ACP agent: its options, commands and context size.
 *
 * Invariants:
 * - Before the agent has opened a chat, this tells what the agent said last time. Nothing is opened for it.
 * - What the user picks before then is set as soon as the chat is open, and before the first message goes out.
 * - A message does not go out when the agent refuses such a pick, or when it would act without asking although the
 *   user saw that it asks. The user sees the agent's own values then, and sends the message again.
 */
import { actsUnasked } from '../../../shared/session-options.js';
import type { SessionInfo } from '../../../shared/types/session-info.js';
import type { AgentMemory, KeptChat } from './agent-memory.js';
import { changeRemark, describeInfo, nameOfValue, NO_INFO, optionRequest, optionWasSet, shownOptions } from './acp-session-info.js';
import type { AgentInfo } from './acp-session-info.js';
import type { Session } from './acp-session.js';
import { noteFrame } from './acp-translate.js';
import type { ChatFrame } from './acp-translate.js';

export interface ChatInfoDeps {
  id: string;
  name: string;
  memory: AgentMemory;
  /** Null while the agent does not run. */
  readsImages(): boolean | null;
  emit(frames: ChatFrame[]): void;
  nameChat(sessionKey: string, title: string): void;
  request(method: string, params: any): Promise<any>;
}

type Value = string | boolean;

const valueIn = (info: AgentInfo, optionId: string) => shownOptions(info).find(({ id }) => id === optionId)?.value;

/** The same options with a chat's own values. An option that the chat has no value for is left out. */
function withValues(info: AgentInfo, { values, model, context, totalTokens }: KeptChat): AgentInfo {
  const put = (options: AgentInfo['options']) => options.flatMap((option) => (Object.hasOwn(values, option.id) ? [{ ...option, value: values[option.id] }] : []));
  return { ...info, title: null, model, context, totalTokens, options: put(info.options), modes: info.modes && (put([info.modes])[0] ?? null) };
}

const toKept = (info: AgentInfo, chosen: string[]): KeptChat => ({
  values: Object.fromEntries(shownOptions(info).map(({ id, value }) => [id, value])),
  chosen, model: info.model, context: info.context, totalTokens: info.totalTokens
});

export class ChatInfos {
  private deps: ChatInfoDeps;
  /** What the user saw in a new chat. A chat with values of its own is in the memory. */
  private seen = new Map<string, AgentInfo>();

  constructor(deps: ChatInfoDeps) {
    this.deps = deps;
  }

  describe({ info }: Session): SessionInfo {
    return describeInfo(info, { images: Boolean(this.deps.readsImages()), isOpen: true });
  }

  /** The answer to `chat.info`. `isSaved` is true for a chat that the agent has, also when it is not open now. */
  tell(sessionKey: string, session: Session | null, isSaved: boolean) {
    return { sessionKey, engineId: this.deps.id, info: session?.isReady ? this.describe(session) : this.preview(sessionKey, isSaved) };
  }

  /** Takes what the agent says about itself. The interface hears of it when the chat is ready. */
  set(session: Session, info: AgentInfo): void {
    const before = session.info;
    if (info === before) return;
    session.info = info;
    // What the agent changed by itself is no longer the user's choice.
    session.chosen = session.chosen.filter((id) => valueIn(before, id) === valueIn(info, id));
    if (info.title !== null && info.title !== before.title) this.deps.nameChat(session.key, info.title);
    if (!session.isReady) return;
    this.send(session.key, this.describe(session));
    const remark = changeRemark(this.deps.name, before, info, session.asked);
    if (remark) this.deps.emit([noteFrame(session.key, remark)]);
    // The context alone changes many times in a turn. `keep` is called at its end.
    if (info.options !== before.options || info.modes !== before.modes || info.commands !== before.commands) this.keep(session);
  }

  /** `session` is null while the agent has not opened the chat. */
  async setOption(sessionKey: string, session: Session | null, isSaved: boolean, optionId: string, value: Value) {
    if (session) {
      await this.change(session, optionId, value);
      this.keep(session);
    } else {
      const info = this.known(sessionKey, isSaved);
      if (!info || shownOptions(info).length === 0) throw new Error(`${this.deps.name} has not opened this chat yet. Send a message first.`);
      // Only to check the option and the value.
      optionRequest(info, '', optionId, value);
      const chosen = (this.deps.memory.chat(sessionKey)?.chosen ?? []).filter((id) => id !== optionId);
      this.deps.memory.setChat(sessionKey, toKept(optionWasSet(info, optionId, value, null), [...chosen, optionId]));
    }
    return this.tell(sessionKey, session, isSaved);
  }

  /** Call it once, when the agent has opened the chat. A reason in `session.problem` holds the next message back. */
  async settle(session: Session, isNew: boolean): Promise<void> {
    const { memory, name } = this.deps;
    const { key } = session;
    const kept = memory.chat(key);
    const before = kept ? this.known(key, true) : this.seen.get(key) ?? null;
    if (isNew || !memory.offer?.isForNewChats) memory.offer = { info: this.offerOf(session), isForNewChats: isNew, images: this.deps.readsImages() };

    const refused: string[] = [];
    for (const id of kept?.chosen ?? []) {
      const value = kept!.values[id];
      try {
        if (valueIn(session.info, id) !== value) await this.change(session, id, value);
        else session.chosen = [...session.chosen, id];
      } catch (err) {
        const option = before && shownOptions(before).find((each) => each.id === id);
        refused.push(`${name} did not set "${option?.name ?? id}" to "${option ? nameOfValue(option) : value}": ${String(err.message).replace(/\.$/, '')}.`);
      }
    }
    const { words, isRisky } = before && refused.length === 0 ? this.compare(before, session.info) : { words: '', isRisky: false };
    if (refused.length > 0) session.problem = `${refused.join(' ')} Your message was not sent. Look at the options below the message box, and send it again.`;
    else if (isRisky) session.problem = `${words} It may act without asking you, so your message was not sent. Look at the options below the message box, and send it again.`;
    else if (words) this.deps.emit([noteFrame(key, words)]);

    session.isReady = true;
    this.seen.delete(key);
    this.keep(session);
    this.send(key, this.describe(session));
  }

  /** Remembers the chat as it is now. */
  keep(session: Session): void {
    if (!session.isReady) return;
    const { memory } = this.deps;
    memory.setChat(session.key, toKept(session.info, session.chosen));
    // They come after the chat was opened, and are the same in every chat.
    if (memory.offer) memory.offer = { ...memory.offer, info: { ...memory.offer.info, commands: session.info.commands } };
  }

  /** The chat starts again, as a new one. */
  forget(sessionKey: string): void {
    this.seen.delete(sessionKey);
    this.deps.memory.setChat(sessionKey, null);
    this.send(sessionKey, this.preview(sessionKey, false));
  }

  private send(sessionKey: string, info: SessionInfo | null): void {
    this.deps.emit([{ type: 'event', event: 'session', payload: { sessionKey, engineId: this.deps.id, info } }]);
  }

  private preview(sessionKey: string, isSaved: boolean): SessionInfo | null {
    const info = this.known(sessionKey, isSaved);
    if (!info) return null;
    if (!isSaved && !this.deps.memory.chat(sessionKey)) this.seen.set(sessionKey, info);
    return describeInfo(info, { images: this.deps.readsImages() ?? this.deps.memory.offer!.images, isOpen: false });
  }

  /** What DRAM knows about a chat that is not open, or null. */
  private known(sessionKey: string, isSaved: boolean): AgentInfo | null {
    const { offer } = this.deps.memory;
    if (!offer) return null;
    const kept = this.deps.memory.chat(sessionKey);
    if (kept) return withValues(offer.info, kept);
    // Nobody knows how the agent's own chat, or one from before DRAM kept this, is set.
    if (isSaved || !offer.isForNewChats) return { ...NO_INFO, commands: offer.info.commands };
    return this.seen.get(sessionKey) ?? offer.info;
  }

  private offerOf({ info }: Session): AgentInfo {
    const commands = info.commands.length > 0 ? info.commands : this.deps.memory.offer?.info.commands ?? [];
    return { ...info, commands, title: null, context: null, totalTokens: null };
  }

  /** Asks the agent. Throws with its reason when it refuses. */
  private async change(session: Session, optionId: string, value: Value): Promise<void> {
    const { method, params } = optionRequest(session.info, session.id, optionId, value);
    const asked = { optionId, value };
    session.asked = asked;
    try {
      const result = await this.deps.request(method, params);
      this.set(session, optionWasSet(session.info, optionId, value, result));
      session.chosen = [...session.chosen.filter((id) => id !== optionId), optionId];
    } finally {
      if (session.asked === asked) session.asked = null;
    }
  }

  /** Words for what differs from what the user saw. `isRisky` when the agent asked before, and now may not. */
  private compare(before: AgentInfo, after: AgentInfo): { words: string; isRisky: boolean } {
    const old = shownOptions(before);
    const changed = shownOptions(after).flatMap((now) => {
      const was = old.find(({ id }) => id === now.id);
      return was && was.value !== now.value ? [{ was, now }] : [];
    });
    return {
      words: changed.length > 0 ? `${this.deps.name} opened this chat with ${changed.map(({ was, now }) => `"${now.name}" on "${nameOfValue(now)}", not "${nameOfValue(was)}"`).join(', and ')}.` : '',
      isRisky: changed.some(({ was, now }) => actsUnasked(now) && !actsUnasked(was))
    };
  }
}
