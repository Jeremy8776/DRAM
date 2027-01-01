/**
 * Hands the work of a chat to a new chat in the same folder, or in a separate copy of it.
 *
 * Invariants:
 * - A brief is made from what was said and done, never from an earlier brief. A chat that came from another one is read
 *   together with that one.
 * - The new chat knows that it is a review before its agent hears a word.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { withImageWords } from '../../shared/image-words.js';
import { inReadingOrder, reportedFiles } from '../../shared/changed-files.js';
import type { ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { Brief, HandoverKind, HandoverOptions } from '../../shared/types/handover.js';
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

/** Files that are made to hold secrets. Their names are told, and never what is in them. */
const SECRET_FILES = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|[^/]+\.(pem|key|p12|pfx|keystore|jks))$/i;
const TITLES: Record<HandoverKind, string> = { continue: '', fresh: 'Fresh eyes: ', review: 'Review: ' };
const MAX_TITLE = 200;
const SIGNS = { added: '+', removed: '-', same: ' ', gap: '...' };

export interface HandoverDeps {
  index: ChatIndex;
  messages: ChatStore<ChatMessage>;
  images: Pick<ImageStore, 'read'>;
  registry: BackendRegistry;
  recorder: { workOf(chatIds: string[]): Promise<Work> };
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
  leftOut: string[];
}

export class Handovers {
  private deps: HandoverDeps;

  constructor(deps: HandoverDeps) {
    this.deps = deps;
  }

  async build(chatId: string, kind: HandoverKind): Promise<Brief> {
    const chat = this.find(chatId);
    const { chatIds, messages, leftOut } = await this.read(chat);
    if (!messages.some(({ role }) => role === 'user')) throw new Error('Nothing was asked in this chat yet, so there is nothing to hand over.');
    const changes = await this.changes(chat, chatIds, messages);
    const known = this.deps.checks.list().find((each) => each.chatId === chatId);
    const { images: kept, imagesSent, ...brief } = makeBrief(kind, {
      ...changes, messages, check: { check: known?.check ?? null, result: known?.result ?? null }, leftOut: [...changes.leftOut, ...leftOut]
    });
    const images = await readNewest(kept, this.deps.images);
    const missing = imagesSent - images.length;
    if (missing > 0) brief.leftOut.push(`${missing} ${missing === 1 ? 'image' : 'images'} that you sent. Only images of the messages in this text can go along, ${MAX_IMAGES} at most, if DRAM still has them and they are not too large`);
    return { leftOut: brief.leftOut, text: this.deps.hide(withImageWords(brief.text, images.length, images.length)), images };
  }

  /** The agent runs before the chat is there, so that a failure leaves nothing behind. */
  async start(chatId: string, kind: HandoverKind, engineId: string, { inNewWorktree = false, withImages = false, withCheck = false }: Partial<HandoverOptions> = {}): Promise<string> {
    const chat = this.find(chatId);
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
    const { id } = index.add({ id: `chat-${randomUUID()}`, title: `${TITLES[kind]}${title}`.slice(0, MAX_TITLE), engineId, ...place, from: { chatId, kind } });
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

  /** What was said in this chat, and in the ones it came from. */
  private async read(chat: ChatRecord, seen: string[] = []): Promise<WholeRecord> {
    const own = (await this.deps.messages.load(chat.id)).map((message) => ({ ...message, chatId: chat.id }));
    if (!chat.from) return { chatIds: [chat.id], messages: own, leftOut: [] };
    const before = seen.includes(chat.from.chatId) ? null : this.deps.index.get(chat.from.chatId);
    if (!before) {
      return { chatIds: [chat.id], messages: own, leftOut: ['What was said before this chat, because that chat was deleted. What this agent was told then stands in its place'] };
    }
    const earlier = await this.read(before, [...seen, chat.id]);
    // An agent that did not hear the earlier one should not hand on its words as if it had.
    const isWhole = chat.from.kind === 'continue';
    return {
      chatIds: [...earlier.chatIds, chat.id],
      messages: [...(isWhole ? earlier.messages : earlier.messages.filter(({ role, byDram }) => role === 'user' && byDram !== 'check')), ...own.filter(({ byDram }) => byDram !== 'brief')],
      leftOut: [...earlier.leftOut, ...(isWhole ? [] : ['What the agent before this one said'])]
    };
  }

  private async changes(chat: ChatRecord, chatIds: string[], messages: ChatMessage[]): Promise<Pick<BriefSource, 'files' | 'isReported' | 'leftOut'>> {
    const reported = (why: string) => {
      const files = this.reported(messages);
      return { files, isReported: true, leftOut: [files.length > 0 ? `Changes that the agent did not report. ${why}` : `What changed in the folder. ${why}`] };
    };
    const engine = chat.engineId !== null && this.deps.registry.hasEngine(chat.engineId) ? this.deps.registry.getEngine(chat.engineId) : null;
    if (engine && !capabilitiesOf(engine).usesFolder) return reported('DRAM does not know in which folder this agent works');
    let work: Work;
    try {
      work = await this.deps.recorder.workOf(chatIds);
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
