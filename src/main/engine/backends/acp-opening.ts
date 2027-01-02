/**
 * Settles, with the user, what an agent gets before it opens a chat: the folder, the tool servers, and the user's
 * rules, skills and memory.
 *
 * Invariants:
 * - Withdrawing an opening answers every question in it with "no", and the chat does not open.
 * - The list of tool servers is settled here and nowhere else, so it stays the same while the chat is open.
 */
import type { GetBrief } from '../../brain/chat-brief.js';
import type { ReadyToolServer, ToolServers } from '../../brain/tool-servers.js';
import type { PermissionQuestion } from './acp-permission.js';
import type { FolderGuard } from './folder-check.js';

export interface OpeningDeps {
  /** Resolves to the answer the user pressed, or null for none. Must settle when `signal` aborts. */
  askUser(question: PermissionQuestion & { sessionKey: string }, signal: AbortSignal): Promise<string | null>;
  getWorkingFolder(sessionKey: string): Promise<string>;
  folderGuard: FolderGuard;
  toolServers: ToolServers;
  /** Without it, the agent is told nothing. */
  brief?: GetBrief;
  debugLog(...args: any[]): void;
}

export interface Opening {
  cwd: string;
  /** In the form that ACP v1 wants. They can hold secrets, so never log them. */
  mcpServers: Record<string, unknown>[];
  /** Only for an agent that says it takes one. ACP wants it again each time that the chat is opened. */
  systemPrompt?: { mode: 'append'; content: { type: 'text'; text: string }[] };
}

export interface Prepared {
  where: Opening;
  /** What the agent must still be told with the first message of a new chat, or empty. */
  brief: string;
}

const pairs = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));

/** ACP v1 knows a local server by its missing `type`. */
export function toAcpServer({ name, transport, target, args, values }: ReadyToolServer): Record<string, unknown> {
  return transport === 'local'
    ? { name, command: target, args, env: pairs(values) }
    : { type: transport, name, url: target, headers: pairs(values) };
}

export class Openings {
  private agentName: string;
  private deps: OpeningDeps;
  private waiting = new Map<string, AbortController>();

  constructor(agentName: string, deps: OpeningDeps) {
    this.agentName = agentName;
    this.deps = deps;
  }

  /** Throws when the chat must not open. `tell` shows a remark of DRAM's own in the chat. */
  async prepare(sessionKey: string, isNew: boolean, capabilities: any, tell: (remark: string) => void): Promise<Prepared> {
    const cwd = await this.deps.getWorkingFolder(sessionKey);
    const opening = new AbortController();
    const { signal } = opening;
    this.waiting.set(sessionKey, opening);
    try {
      const ask = (question: PermissionQuestion) => this.deps.askUser({ ...question, sessionKey }, signal).catch((err) => {
        this.deps.debugLog('[ACP] No answer to a question about opening a chat, so it counts as no:', err.message);
        return null;
      });
      if (!await this.deps.folderGuard.allow(cwd, this.agentName, ask, signal)) {
        throw new Error(`${this.agentName} did not open this chat's folder, because you did not choose to open it. Send the message again to see its files once more.`);
      }
      const { http, sse } = capabilities.mcpCapabilities || {};
      const chat = { id: sessionKey, agentName: this.agentName, isNew, accepts: { http: http === true, sse: sse === true } };
      const { servers, remarks } = await this.deps.toolServers.choose(chat, ask, signal);
      const brief = await this.deps.brief?.({ readsFiles: true }) ?? { text: '', remarks: [] };
      if (signal.aborted) throw new Error(`${this.agentName} did not open this chat, because it was stopped.`);
      [...remarks, ...brief.remarks].forEach(tell);
      const where: Opening = { cwd, mcpServers: servers.map(toAcpServer) };
      if (!brief.text || !capabilities.sessionCapabilities?.systemPrompt) return { where, brief: brief.text };
      return { where: { ...where, systemPrompt: { mode: 'append', content: [{ type: 'text', text: brief.text }] } }, brief: '' };
    } finally {
      this.waiting.delete(sessionKey);
    }
  }

  cancel(sessionKey: string): void {
    this.waiting.get(sessionKey)?.abort();
  }

  cancelAll(): void {
    for (const opening of this.waiting.values()) opening.abort();
  }
}
