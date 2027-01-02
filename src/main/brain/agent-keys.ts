/**
 * Gives the user's saved keys to agents. Each key is kept once, encrypted, in the same place as the secrets of tool
 * servers, and an agent finds it in an environment variable of its program.
 *
 * Invariants:
 * - A key goes to an agent only after the user's yes for this key, this agent and this variable. A key that is deleted
 *   and an agent that is removed take the yes with them.
 * - A value goes into the program's environment and nowhere else. What is saved about a yes has names only.
 * - The variable's own name must say that it holds a key. So none of these can change how a program runs, as PATH can.
 */
import { createHash } from 'crypto';
import { looksSecret } from '../../shared/secret-words.js';
import type { KeyHolder } from '../../shared/types/keys.js';
import type { PermissionQuestion } from '../engine/backends/acp-permission.js';
import { KeyedQueue } from '../keyed-queue.js';

export const GRANTS_KEY = 'keyGrants';
const GIVE = 'give';
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
/** Shorter values could be part of any word, so they are not taken out of messages. */
const MIN_HIDDEN = 6;

interface Grant {
  key: string;
  engineId: string;
  variable: string;
}

export interface KeyEngine {
  id: string;
  name: string;
  isRunning: boolean;
}

export interface AgentKeysDeps {
  stateManager: { get(key: string): unknown; set(key: string, value: unknown): Promise<boolean> };
  secrets: { get(name: string): string | null; names(): string[] };
  /** The engines that take keys from DRAM. */
  engines(): KeyEngine[];
  /** Resolves to the answer the user pressed, or null for none. */
  ask(question: PermissionQuestion): Promise<string | null>;
}

export function giveKeyQuestion(key: string, agentName: string, variable: string): PermissionQuestion {
  return {
    title: `Give the key ${key} to ${agentName}?`,
    message: `${agentName} gets it each time that DRAM starts it. The agent, and every program that it runs, can then read the key and use it. DRAM does not show the key, but cannot stop an agent from sending it somewhere. Give it only to an agent that you trust with it.`,
    detail: `Key: ${key}\nAgent: ${agentName}\nVariable: ${variable}`,
    raw: '',
    choices: [
      { id: 'no', label: 'No', tone: 'no', lasting: false },
      { id: GIVE, label: 'Give it', tone: 'yes', lasting: true }
    ]
  };
}

const isGrant = (each: any): each is Grant => [each?.key, each?.engineId, each?.variable].every((part) => typeof part === 'string');
const printOf = (values: Record<string, string>) => createHash('sha256').update(JSON.stringify(Object.entries(values).sort())).digest('hex');

export class AgentKeys {
  private deps: AgentKeysDeps;
  private queue = new KeyedQueue();
  /** What each agent's program was started with, as a print. */
  private started = new Map<string, string>();
  private given = new Set<string>();

  constructor(deps: AgentKeysDeps) {
    this.deps = deps;
  }

  private grants(): Grant[] {
    const saved = this.deps.stateManager.get(GRANTS_KEY);
    return Array.isArray(saved) ? saved.filter(isGrant) : [];
  }

  private change(next: (grants: Grant[]) => Grant[]): Promise<void> {
    return this.queue.run(GRANTS_KEY, async () => {
      if (!await this.deps.stateManager.set(GRANTS_KEY, next(this.grants()))) throw new Error('DRAM could not save this, so nothing changed.');
    });
  }

  private valuesFor(engineId: string): Record<string, string> {
    const found = this.grants().filter((grant) => grant.engineId === engineId).map(({ key, variable }) => [variable, this.deps.secrets.get(key)]);
    return Object.fromEntries(found.filter(([, value]) => value));
  }

  /** The variables for a program that is about to start. Never show or log these. */
  take(engineId: string): Record<string, string> {
    const values = this.valuesFor(engineId);
    for (const value of Object.values(values)) this.given.add(value);
    this.started.set(engineId, printOf(values));
    return values;
  }

  /** Takes every key that an agent got since DRAM started out of a text. */
  hide(text: string): string {
    return [...this.given].filter(({ length }) => length >= MIN_HIDDEN).reduce((rest, value) => rest.replaceAll(value, '(key)'), text);
  }

  needsRestart({ id, isRunning }: KeyEngine): boolean {
    return isRunning && this.started.has(id) && this.started.get(id) !== printOf(this.valuesFor(id));
  }

  holders(key: string): KeyHolder[] {
    const engines = this.deps.engines();
    return this.grants().filter((grant) => grant.key === key).flatMap(({ engineId, variable }) => {
      const engine = engines.find(({ id }) => id === engineId);
      return engine ? [{ engineId, name: engine.name, variable, needsRestart: this.needsRestart(engine) }] : [];
    });
  }

  /** False when the user says no. */
  async give(key: string, engineId: string, variable: string): Promise<boolean> {
    const engine = this.deps.engines().find(({ id }) => id === engineId);
    if (!engine) throw new Error('This agent does not take keys from DRAM.');
    if (!this.deps.secrets.names().includes(key)) throw new Error(`DRAM has no key with the name ${key}.`);
    if (!VARIABLE.test(variable)) throw new Error('The name of the variable can have letters, digits and _, and starts with a letter.');
    if (!looksSecret(variable)) throw new Error('The name of the variable must say that it holds a key or a token, such as SERVICE_API_KEY.');
    // Windows reads both names as one.
    const isSame = (other: Grant) => other.engineId === engineId && other.variable.toUpperCase() === variable.toUpperCase();
    const taken = this.grants().find((other) => isSame(other) && other.key !== key);
    if (taken) throw new Error(`${engine.name} has the key ${taken.key} in ${taken.variable} already. Take that one back first.`);

    if (await this.deps.ask(giveKeyQuestion(key, engine.name, variable)) !== GIVE) return false;
    // While the question was open, the key or the agent may have gone.
    if (!this.deps.secrets.names().includes(key) || !this.deps.engines().some(({ id }) => id === engineId)) throw new Error('The key or the agent is not there any more, so nothing changed.');
    await this.change((grants) => [...grants.filter((other) => !isSame(other)), { key, engineId, variable }]);
    return true;
  }

  takeBack(key: string, engineId: string, variable: string): Promise<void> {
    return this.change((grants) => grants.filter((grant) => !(grant.key === key && grant.engineId === engineId && grant.variable === variable)));
  }

  /** The key is deleted. Another one with its name must not go to the same agents. */
  forgetKey(key: string): Promise<void> {
    return this.change((grants) => grants.filter((grant) => grant.key !== key));
  }

  /** The agent is removed. Another one with its id must not get its keys. */
  forgetAgent(engineId: string): Promise<void> {
    return this.change((grants) => grants.filter((grant) => grant.engineId !== engineId));
  }
}
