/**
 * Hands the work of a chat to a new chat in the same folder, or in a separate copy of it.
 *
 * Invariants:
 * - A brief is made from what was said and done, never from an earlier brief. A chat that came from another one is read
 *   together with that one.
 * - The new chat knows that it is a review before its agent hears a word.
 * - A new chat belongs to a point of the first one. What is said there later is not part of it.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { withImageWords } from '../../shared/image-words.js';
import { inReadingOrder, reportedFiles } from '../../shared/changed-files.js';
import type { ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import { countTurns, isTurnStart, splitAtTurn } from '../../shared/chat-turns.js';
import type { Brief, ChatTree, HandoverKind, HandoverOptions } from '../../shared/types/handover.js';
import type { ChatIndex } from '../chats/chat-index.js';
import type { Work } from '../checkpoints/turn-recorder.js';
import type { DoneChecks } from '../checks/done-check.js';
import { capabilitiesOf } from '../engine/backends/backend-registry.js';
import type { BackendRegistry } from '../engine/backends/backend-registry.js';
import type { ChatStore } from '../engine/backends/chat-files.js';
import type { ImageStore } from '../engine/backends/image-files.js';
import type { Worktrees } from '../worktrees/worktrees.js';
import { makeBrief } from './brief.js';
import type { BriefFile, BriefSource, ToldMessage } from './brief.js';
import { MAX_IMAGES, readNewest } from './brief-images.js';
import type { KeptImage } from './brief-images.js';
import { askedIn, makeTree } from './chat-tree.js';

/** Files that are made to hold secrets. Their names are told, and never what is in them. */
const SECRET_FILES = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|[^/]+\.(pem|key|p12|pfx|keystore|jks))$/i;
const TITLES: Record<HandoverKind, string> = { continue: '', fresh: 'Fresh eyes: ', review: 'Review: ', branch: 'Branch: ' };
const MAX_TITLE = 200;
/** A chat that is named after what was asked in it. */
const MAX_REQUEST_TITLE = 48;
const SIGNS = { added: '+', removed: '-', same: ' ', gap: '...' };

export interface HandoverDeps {
  index: ChatIndex;
  messages: ChatStore<ChatMessage>;
  images: Pick<ImageStore, 'read'>;
  registry: BackendRegistry;
  recorder: { workOf(chatIds: string[], without?: string[]): Promise<Work> };
  checks: Pick<DoneChecks, 'list' | 'set'>;
  getDefaultFolder(): Promise<string>;
  worktrees: Pick<Worktrees, 'make'>;
  /** Takes the secrets of tool servers out of a text. */
  hide(text: string): string;
}

interface WholeRecord {
  /** This chat and the ones it came from, the oldest first. */
  chatIds: string[];
  messages: ToldMessage[];
  /** What came after the point where the new chat begins, in any of these chats. */
  later: ToldMessage[];
  leftOut: string[];
}

/** A review stays a review: what comes from it must not get the right to change files by the way. */
function checkBranch(chat: ChatRecord, at: number | undefined): void {
  if (chat.from?.kind === 'review') throw new Error('A review has no branches. Hand it over, or use its findings in the first chat.');
  if (!Number.isInteger(at) || at! < 0) throw new Error('DRAM does not know from which point to branch.');
}

function titleFrom(request: string): string {
  const line = request.split('\n').find((each) => each.trim())?.trim().replace(/\s+/g, ' ') ?? '';
  return line.length > MAX_REQUEST_TITLE ? `${line.slice(0, MAX_REQUEST_TITLE - 1).trimEnd()}…` : line;
}

/** At a branch, the user's own words are in the same message as the brief. An image of the chat before is there again. */
function withoutBrief(message: ToldMessage, earlier: ToldMessage[]): ToldMessage[] {
  if (message.byDram !== 'brief') return [message];
  if (message.asked === undefined) return [];
  const { byDram: _not, images: _count, ...rest } = message;
  const imageFiles = (message.imageFiles ?? []).filter((name) => !earlier.some((each) => each.imageFiles?.includes(name)));
  return [{ ...rest, content: message.asked, imageFiles, ...(imageFiles.length > 0 ? { images: imageFiles.length } : {}) }];
}

export class Handovers {
  private deps: HandoverDeps;

  constructor(deps: HandoverDeps) {
    this.deps = deps;
  }

  /** This chat with all that it came from, and all that came from those. */
  async tree(chatId: string): Promise<ChatTree> {
    const { index, messages, registry } = this.deps;
    return (await makeTree(this.find(chatId).id, {
      chats: index.list(), load: (id) => messages.load(id),
      nameOf: (id) => (registry.hasEngine(id) ? registry.getEngine(id).name : null)
    }))!;
  }

  async build(chatId: string, kind: HandoverKind, at?: number): Promise<Brief> {
    const chat = this.find(chatId);
    if (kind === 'branch') return this.buildBranch(chat, at);
    const record = await this.read(chat, at);
    if (!record.messages.some(({ role }) => role === 'user')) throw new Error('Nothing was asked in this chat yet, so there is nothing to hand over.');
    return this.write(chat, kind, record);
  }

  private async buildBranch(chat: ChatRecord, at?: number): Promise<Brief> {
    checkBranch(chat, at);
    const record = await this.read(chat, at);
    const next = record.later.find((message) => message.chatId === chat.id && isTurnStart(message));
    const request = next ? this.deps.hide(askedIn(next)) : '';
    const own = (next?.imageFiles ?? []).map((name) => ({ chatId: chat.id, name }));
    if (!record.messages.some(({ role }) => role === 'user')) return { text: '', leftOut: [], images: await readNewest(own, this.deps.images), request };
    return { ...await this.write(chat, 'branch', record, own), request };
  }

  /** `more` are images that go along besides those of the messages in the text. */
  private async write(chat: ChatRecord, kind: HandoverKind, { chatIds, messages, later, leftOut }: WholeRecord, more: KeptImage[] = []): Promise<Brief> {
    const chatId = chat.id;
    const changes = await this.changes(chat, chatIds, messages, later);
    // What another chat went on with is no part of this one.
    const turns = countTurns(later.filter((message) => message.chatId === chatId));
    if (turns > 0) leftOut = [`What was said and done after this point (${turns} ${turns === 1 ? 'request' : 'requests'}). The files stay as they are now`, ...leftOut];
    // A result from after this point says nothing about the work before it.
    const known = turns > 0 ? undefined : this.deps.checks.list().find((each) => each.chatId === chatId);
    const { images: kept, imagesSent, ...brief } = makeBrief(kind, {
      ...changes, messages, check: { check: known?.check ?? null, result: known?.result ?? null }, leftOut: [...changes.leftOut, ...leftOut]
    });
    const images = await readNewest([...kept, ...more], this.deps.images);
    const missing = imagesSent + more.length - images.length;
    if (missing > 0) brief.leftOut.push(`${missing} ${missing === 1 ? 'image' : 'images'} that you sent. Only images of the messages in this text can go along, ${MAX_IMAGES} at most, if DRAM still has them and they are not too large`);
    return { leftOut: brief.leftOut, text: this.deps.hide(withImageWords(brief.text, images.length, images.length)), images };
  }

  /** The agent runs before the chat is there, so that a failure leaves nothing behind. */
  async start(chatId: string, kind: HandoverKind, engineId: string, { inNewWorktree = false, withImages = false, withCheck = false, at, request = '' }: Partial<HandoverOptions> = {}): Promise<string> {
    const chat = this.find(chatId);
    if (kind === 'branch') checkBranch(chat, at);
    const { index, registry } = this.deps;
    const engine = registry.getEngine(engineId);
    if (kind === 'review' && !capabilitiesOf(engine).canReview) throw new Error(`DRAM cannot keep ${engine.name} from changing files, so it cannot review here.`);
    const folder = chat.folder ?? await this.deps.getDefaultFolder();
    if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) throw new Error("This chat's folder does not exist any more.");
    await registry.startEngine(engine);
    if (!engine.isConnected()) throw new Error(engine.getNotReadyReason?.() || `${engine.name} is not ready.`);
    if (withImages && capabilitiesOf(engine).readsImages === false) throw new Error(`${engine.name} cannot read images. Untick the images, and send again.`);
    const title = Object.values(TITLES).reduce((text, prefix) => (prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text), chat.title);
    const made = inNewWorktree ? await this.deps.worktrees.make(folder) : null;
    const place = made ? { folder: made.folder, worktree: { id: made.id, folder } } : { folder, ...(chat.worktree ? { worktree: chat.worktree } : {}) };
    const turns = countTurns(await this.deps.messages.load(chatId));
    const { id } = index.add({
      id: `chat-${randomUUID()}`, title: (kind === 'branch' && titleFrom(request)) || `${TITLES[kind]}${title}`.slice(0, MAX_TITLE), engineId, ...place,
      from: { chatId, kind, at: Math.min(at ?? turns, turns) }
    });
    const check = withCheck && kind !== 'review' ? this.deps.checks.list().find((each) => each.chatId === chatId)?.check : null;
    if (check?.isOn) {
      try {
        await this.deps.checks.set(id, check);
      } catch (err) {
        index.remove(id);
        throw new Error(`The check cannot go along. ${err.message} Untick it, and send again.`);
      }
    }
    return id;
  }

  private find(chatId: string): ChatRecord {
    const chat = this.deps.index.get(chatId);
    if (!chat) throw new Error('DRAM does not have this chat.');
    return chat;
  }

  /** What was said in the first `turns` turns of this chat, and in the ones it came from until it left them. */
  private async read(chat: ChatRecord, turns = Infinity, seen: string[] = []): Promise<WholeRecord> {
    const { kept: own, later } = splitAtTurn((await this.deps.messages.load(chat.id)).map((message) => ({ ...message, chatId: chat.id })), turns);
    if (!chat.from) return { chatIds: [chat.id], messages: own, later, leftOut: [] };
    const before = seen.includes(chat.from.chatId) ? null : this.deps.index.get(chat.from.chatId);
    if (!before) {
      return { chatIds: [chat.id], messages: own, later, leftOut: ['What was said before this chat, because that chat was deleted. What this agent was told then stands in its place'] };
    }
    const earlier = await this.read(before, chat.from.at, [...seen, chat.id]);
    // An agent that did not hear the earlier one should not hand on its words as if it had.
    const isWhole = chat.from.kind === 'continue' || chat.from.kind === 'branch';
    return {
      chatIds: [...earlier.chatIds, chat.id],
      messages: [...(isWhole ? earlier.messages : earlier.messages.filter(({ role, byDram }) => role === 'user' && byDram !== 'check')), ...own.flatMap((message) => withoutBrief(message, earlier.messages))],
      later: [...earlier.later, ...later],
      leftOut: [...earlier.leftOut, ...(isWhole ? [] : ['What the agent before this one said'])]
    };
  }

  private async changes(chat: ChatRecord, chatIds: string[], messages: ChatMessage[], later: ChatMessage[]): Promise<Pick<BriefSource, 'files' | 'isReported' | 'leftOut'>> {
    const reported = (why: string) => {
      const files = this.reported(messages);
      return { files, isReported: true, leftOut: [files.length > 0 ? `Changes that the agent did not report. ${why}` : `What changed in the folder. ${why}`] };
    };
    const engine = chat.engineId !== null && this.deps.registry.hasEngine(chat.engineId) ? this.deps.registry.getEngine(chat.engineId) : null;
    if (engine && !capabilitiesOf(engine).usesFolder) return reported('DRAM does not know in which folder this agent works');
    let work: Work;
    try {
      work = await this.deps.recorder.workOf(chatIds, later.flatMap(({ changes }) => changes?.id ?? []));
    } catch (err) {
      return reported(err.message);
    }
    const lost = messages.filter(({ changes }) => changes && !work.turnIds.includes(changes.id)).length;
    if (work.turnIds.length === 0 && lost > 0) return reported('DRAM has no copies of these turns');
    const leftOut = lost > 0 ? [`What changed in ${lost} ${lost === 1 ? 'turn' : 'turns'} without copies`] : [];
    if (work.notCopied.length > 0) leftOut.push(`What changed in ${work.notCopied.length} places that DRAM does not copy, such as other git projects and very large files`);
    if (work.unread > 0) leftOut.push(`The changes in ${work.unread} more files`);
    return { files: this.hideSecrets(inReadingOrder(work.files), leftOut), isReported: false, leftOut };
  }

  private reported(messages: ChatMessage[]): BriefFile[] {
    const files = reportedFiles(messages.flatMap(({ parts }) => parts ?? []));
    return this.hideSecrets(files.map(({ path, lines }) => ({
      path: path.replace(/\\/g, '/'), kind: 'changed' as const,
      added: lines.filter(({ type }) => type === 'added').length, removed: lines.filter(({ type }) => type === 'removed').length,
      patch: lines.map(({ type, text }) => `${SIGNS[type]}${text}`).join('\n') || null
    })), []);
  }

  private hideSecrets(files: BriefFile[], leftOut: string[]): BriefFile[] {
    return files.map((file) => {
      if (!SECRET_FILES.test(file.path)) return file;
      if (file.patch) leftOut.push(`The changes in ${file.path}, because such a file can hold secrets`);
      return { ...file, patch: null };
    });
  }
}
