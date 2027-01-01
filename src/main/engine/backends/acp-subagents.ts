/**
 * The subagents that ACP agents show: who started each one, what it says and does, and how it stands.
 *
 * Invariants:
 * - DRAM only watches. It starts, prompts, opens and closes no subagent, and it asks one to stop only when the agent
 *   allows that now.
 * - A subagent never moves to another parent, and a session that DRAM does not know gets no place.
 * - Nothing is guessed. What an agent sends again from an old chat says neither that a subagent works, nor that it can
 *   be stopped.
 * - Its row is in the reply in which it began. When it begins again in a later turn, it gets a new one there.
 * https://agentclientprotocol.com/protocol/v1/subagents
 */
import path from 'path';
import { changePart, findPart, isAtWork, readToolData } from '../../../shared/message-parts.js';
import type { AgentPart, PartChange, PartNews } from '../../../shared/types/message-parts.js';
import { noticeFrames } from './acp-notice.js';
import { applyRecord, isRecordUpdate, recordFrame } from './acp-record.js';
import type { Reply } from './acp-record.js';
import { shownText } from './acp-registry-format.js';
import { dropQuestions } from './acp-requests.js';
import type { Asker } from './acp-requests.js';
import { isOver, liveReply, repliesOf } from './acp-session.js';
import type { Session } from './acp-session.js';
import { readEntries, startTurn, translateUpdate } from './acp-translate.js';
import type { ChatFrame, TurnState } from './acp-translate.js';

const MAX_TITLE = 200;
const MAX_TEXT = 2000;

interface Child {
  id: string;
  root: Session;
  /** The session that started it: another subagent, or the chat's own. */
  parentId: string;
  /** The parent's words. */
  title: string;
  description: string;
  /** Its own words, for when the parent has none. */
  ownTitle: string;
  /** Empty when it works where its parent does. */
  folder: string;
  state: Pick<AgentPart, 'state' | 'stopReason' | 'error'>;
  canStop: boolean;
  /** The user stopped it, and the agent has not said yet how it stands. */
  isStopping: boolean;
  /** Only to read its updates. What it did is in the reply. */
  turn: TurnState;
  questions: Set<AbortController>;
}

export interface SubagentDeps {
  agentName: string;
  emit(frames: ChatFrame[]): void;
  /** Begins a reply outside a turn. */
  begin(root: Session): Reply;
  /** A subagent did something or changed its state. */
  onNews(root: Session): void;
}

const NOT_SAID = { state: '' };
const isObject = (value: any) => typeof value === 'object' && value !== null && !Array.isArray(value);

function readState(value: any): Child['state'] {
  if (!isObject(value) || typeof value.state !== 'string') return NOT_SAID;
  const stopReason = shownText(value.stopReason, 50);
  const error = shownText(value.error?.message, MAX_TEXT);
  return { state: value.state.slice(0, 50), ...(stopReason ? { stopReason } : {}), ...(error ? { error } : {}) };
}

/** What one translated update adds to the record of a subagent. */
function newsOf(before: TurnState, turn: TurnState, [frame]: ChatFrame[]): PartNews | null {
  // The frame can hold earlier words again.
  if (turn.text !== before.text) return { text: turn.text.slice(before.text.length), messageId: turn.messageId };
  const { stream, data } = frame?.payload ?? {};
  if (stream === 'assistant') return { thought: data.thinking };
  if (stream === 'tool') return { tool: readToolData(data) };
  return stream === 'plan' ? { entries: readEntries(data.entries) } : null;
}

export class Subagents {
  private deps: SubagentDeps;
  private children = new Map<string, Child>();

  constructor(deps: SubagentDeps) {
    this.deps = deps;
  }

  // ---- What the chat asks ----------------------------------------------------

  has(root: Session): boolean {
    return this.of(root).length > 0;
  }

  isWorking(root: Session): boolean {
    return this.of(root).some(({ state }) => isAtWork(state));
  }

  /** What to call the agent of a session. Empty when DRAM does not know it. */
  nameOf(root: Session, sessionId: string): string {
    if (sessionId === root.id) return this.deps.agentName;
    const child = this.children.get(sessionId);
    return child?.root === root ? this.titleOf(child) || 'a subagent' : '';
  }

  /** Who asks, for a request from a subagent. Null when it may not ask now. */
  asker(sessionId: unknown): Asker | null {
    const child = this.children.get(String(sessionId));
    if (!child || child.isStopping) return null;
    const { root, turn, questions } = child;
    return { sessionKey: root.key, name: `The ${this.labelOf(child)}`, folder: this.folderOf(child), tools: turn.tools, questions };
  }

  /** Throws when the agent does not allow it. Otherwise the caller sends the cancel. */
  stop(root: Session | null, id: unknown): void {
    const child = this.children.get(String(id));
    if (!child || child.root !== root || !child.canStop) throw new Error(`${this.deps.agentName} does not let DRAM stop this subagent now.`);
    child.isStopping = true;
    dropQuestions(child.questions);
  }

  /** The chat is cleared, or opened again. */
  forget(root: Session): void {
    for (const child of this.of(root)) {
      dropQuestions(child.questions);
      this.children.delete(child.id);
    }
  }

  /** The agent is gone, so nobody hears any more how its subagents stand. */
  lose(): void {
    for (const child of this.children.values()) {
      dropQuestions(child.questions);
      const was = child.canStop || isAtWork(child.state);
      child.canStop = false;
      if (isAtWork(child.state)) child.state = { state: 'unknown' };
      if (was) this.change(child, this.homeOf(child), { put: this.describe(child) });
    }
    this.children.clear();
  }

  // ---- What the agent sends ----------------------------------------------------

  /** An update in the record of a subagent. Returns false when DRAM does not know that session. */
  onUpdate(sessionId: unknown, update: any): boolean {
    const child = this.children.get(String(sessionId));
    if (!child) return false;
    const { root } = child;
    if (update.sessionUpdate === 'subagent_update') {
      this.announce(root, child.id, update);
    } else if (update.sessionUpdate === 'notice') {
      this.deps.emit(noticeFrames(root.key, this.labelOf(child), update));
    } else if (update.sessionUpdate === 'session_info_update') {
      if (typeof update.title !== 'string') return true;
      child.ownTitle = shownText(update.title, MAX_TITLE).replace(/\s+/g, ' ');
      this.show(child);
    } else if (isRecordUpdate(update)) {
      // A message to one that rests is how new work begins.
      const isNewWork = update.sessionUpdate === 'session_message' && update.senderSessionId !== child.id && child.state.state === 'idle';
      const home = this.place(child, isNewWork);
      const record = { parts: home ? this.partIn(home, child)?.parts : [] };
      const news = applyRecord(update, { replies: [record], live: record, begin: () => null, self: child.id, nameOf: (id) => this.nameOf(root, id) });
      if (news) this.change(child, home, { type: 'agent', id: child.id, news: { change: news.change } });
    } else {
      const { turn, frames } = translateUpdate(child.turn, this.named(root, update));
      const news = newsOf(child.turn, turn, frames);
      child.turn = turn;
      if (news) this.change(child, this.place(child, false), { type: 'agent', id: child.id, news });
    }
    this.deps.onNews(root);
    return true;
  }

  /** News about a subagent, from the session that started it. The first one makes it known. */
  announce(root: Session, parentId: string, update: any): void {
    const { sessionId: id, title, description, capabilities, state, cwd } = update;
    if (typeof id !== 'string' || !id || id === root.id) return;
    const known = this.children.get(id);
    // It cannot get another parent. This also keeps a subagent from being above itself.
    if (known && (known.root !== root || known.parentId !== parentId)) return;
    if (!known && id === parentId) return;
    const child = known ?? {
      id, root, parentId, title: '', description: '', ownTitle: '', folder: '', state: NOT_SAID, canStop: false, isStopping: false,
      turn: startTurn(id, root.key).turn, questions: new Set<AbortController>()
    };
    this.children.set(id, child);
    if (title !== undefined) child.title = shownText(title, MAX_TITLE).replace(/\s+/g, ' ');
    if (description !== undefined) child.description = shownText(description, MAX_TEXT);
    if (cwd !== undefined) child.folder = typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : '';
    if (capabilities !== undefined) child.canStop = !root.replay && isObject(capabilities?.cancel);
    const wasIdle = child.state.state === 'idle';
    if (state !== undefined) {
      const next = readState(state);
      // How it ended is history worth showing. That it worked then says nothing about now.
      child.state = root.replay && next.state !== 'idle' ? NOT_SAID : next;
      child.isStopping = false;
      if (next.state === 'idle') {
        // What it says next is another answer.
        child.turn = { ...child.turn, needsBreak: child.turn.text !== '' };
        if (next.stopReason === 'cancelled') dropQuestions(child.questions);
      }
    }
    this.show(child, wasIdle && child.state.state === 'running');
    this.deps.onNews(root);
  }

  // ---- Its place in the chat ---------------------------------------------------

  private of(root: Session): Child[] {
    return [...this.children.values()].filter((child) => child.root === root);
  }

  private titleOf = ({ title, ownTitle }: Child) => title || ownTitle;

  private labelOf(child: Child): string {
    const title = this.titleOf(child);
    return `${title ? `subagent "${title}"` : 'subagent'} of ${this.deps.agentName}`;
  }

  /** Empty when it works in the folder of the chat. */
  private folderOf(child: Child): string {
    const parent = this.children.get(child.parentId);
    const folder = child.folder || (parent ? this.folderOf(parent) : '');
    return folder && path.relative(child.root.folder, folder) !== '' ? folder : '';
  }

  private partIn = ({ parts = [] }: Reply, { id }: Child) => findPart(parts, 'agent', id) as AgentPart | undefined;

  private describe(child: Child): AgentPart {
    const { id, parentId, root, description, state, canStop } = child;
    const folder = this.folderOf(child);
    return {
      type: 'agent', id, ...(parentId === root.id ? {} : { parent: parentId }), title: this.titleOf(child), ...(description ? { description } : {}),
      ...state, ...(canStop ? { canStop } : {}), ...(folder ? { folder } : {}), parts: []
    };
  }

  private homeOf = (child: Child): Reply | null => repliesOf(child.root).filter((reply) => this.partIn(reply, child)).at(-1) ?? null;

  /** The reply with its row. `isNewWork` is true when it begins again after it was done. Null when there is no place. */
  private place(child: Child, isNewWork: boolean): Reply | null {
    const { root, turn } = child;
    const home = this.homeOf(child);
    const live = liveReply(root);
    if (home && (!isNewWork || !live || live === home)) return home;
    // What an agent still sends after the user stopped it is not shown, except that something works on.
    const reply = live ?? (root.isMuted && !isAtWork(child.state) ? null : this.deps.begin(root));
    if (!reply) return null;
    child.turn = { ...startTurn(child.id, root.key).turn, tools: turn.tools };
    this.change(child, reply, { put: this.describe(child) });
    return reply;
  }

  private show(child: Child, isNewWork = false): void {
    this.change(child, this.place(child, isNewWork), { put: this.describe(child) });
  }

  private change({ root }: Child, reply: Reply | null, change: PartChange): void {
    if (!reply) return;
    const before = reply.parts ?? [];
    reply.parts = changePart(before, change);
    if (reply.parts !== before && !root.replay) this.deps.emit([recordFrame(root.key, reply, change, isOver(root, reply))]);
  }

  /** Writes the name of a subagent where a tool call only points at its session. */
  named(root: Session, update: any): any {
    if (!Array.isArray(update?.content) || !update.content.some((item: any) => item?.type === 'session')) return update;
    const words = (id: unknown) => `Subagent: ${this.nameOf(root, String(id)) || 'not known any more'}`;
    return { ...update, content: update.content.map((item: any) => (item?.type === 'session' ? { type: 'content', content: { type: 'text', text: words(item.sessionId) } } : item)) };
  }
}

/** The subagents in one reply that used a tool, which can have changed a file. */
export const busySubagents = ({ parts = [] }: Reply): string[] =>
  parts.filter((part): part is AgentPart => part.type === 'agent' && part.parts.some(({ type }) => type === 'tool')).map(({ id }) => id);
