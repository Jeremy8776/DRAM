/**
 * Starts a comparison: two new chats, each with its own agent in its own separate copy of the project.
 *
 * Invariants:
 * - Both copies have the same content, so a difference in the results comes from the agents.
 * - Nothing is sent here. The user sends the message, and both agents get the same words.
 * - There is no judge. The user picks.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import type { ChatRecord, StartedComparison } from '../../shared/types/chat.js';
import type { ChatIndex } from '../chats/chat-index.js';
import type { DoneChecks } from '../checks/done-check.js';
import { capabilitiesOf } from '../engine/backends/backend-registry.js';
import type { BackendRegistry, GatewayEngine } from '../engine/backends/backend-registry.js';
import type { Worktrees } from '../worktrees/worktrees.js';

export interface ComparisonDeps {
  index: Pick<ChatIndex, 'get' | 'add'>;
  registry: Pick<BackendRegistry, 'getEngine' | 'startEngine'>;
  checks: Pick<DoneChecks, 'list' | 'set'>;
  worktrees: Pick<Worktrees, 'makeTwo'>;
  getDefaultFolder(): Promise<string>;
}

export class Comparisons {
  private deps: ComparisonDeps;

  constructor(deps: ComparisonDeps) {
    this.deps = deps;
  }

  /** Takes the project and the check from this chat. */
  async start(chatId: string, engineIds: [string, string]): Promise<StartedComparison> {
    const { index, registry, worktrees } = this.deps;
    const chat = index.get(chatId);
    if (!chat) throw new Error('DRAM does not have this chat.');
    if (chat.started) throw new Error('This chat has started. Open a new chat to compare two agents.');
    const engines = engineIds.map((id) => registry.getEngine(id));
    for (const engine of engines) if (!capabilitiesOf(engine).usesFolder) throw new Error(`DRAM cannot give ${engine.name} a folder to work in, so it cannot be compared here.`);
    // A copy of a copy would bring its work back to the wrong place.
    const folder = chat.worktree?.folder ?? chat.folder ?? await this.deps.getDefaultFolder();
    if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) throw new Error("This chat's folder does not exist any more.");
    // Before the copies, so that an agent that does not start leaves nothing behind.
    for (const engine of new Set(engines)) await this.startEngine(engine);

    const copies = await worktrees.makeTwo(folder);
    const ids: [string, string] = [`chat-${randomUUID()}`, `chat-${randomUUID()}`];
    const addSide = (at: 0 | 1): ChatRecord => index.add({
      id: ids[at], title: chat.title, engineId: engineIds[at], folder: copies[at].folder, worktree: { id: copies[at].id, folder },
      pair: { with: ids[1 - at], side: at === 0 ? 'left' : 'right' }
    });
    addSide(0);
    addSide(1);
    return { ids, problem: await this.copyCheck(chatId, ids) };
  }

  private async startEngine(engine: GatewayEngine): Promise<void> {
    await this.deps.registry.startEngine(engine);
    if (!engine.isConnected()) throw new Error(engine.getNotReadyReason?.() || `${engine.name} is not ready.`);
  }

  /** Both results are measured in the same way. */
  private async copyCheck(chatId: string, ids: string[]): Promise<string | null> {
    const check = this.deps.checks.list().find((each) => each.chatId === chatId)?.check;
    if (!check?.isOn) return null;
    try {
      for (const id of ids) await this.deps.checks.set(id, check);
      return null;
    } catch (err) {
      return `The check is not on in this comparison. ${err.message}`;
    }
  }
}
