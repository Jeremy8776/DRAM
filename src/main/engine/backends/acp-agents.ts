/**
 * The ACP agents that DRAM can chat with. The adapter is the same for all of them.
 *
 * - `ACP_AGENTS` are the ones DRAM ships. Add one only after a real chat has worked through it.
 * - The user adds others. Those passed a test on this computer (`acp-probe.ts`), and nobody else checked them.
 */
import path from 'path';
import type { AgentReport } from '../../../shared/types/agents.js';
import type { UsageField } from './acp-usage.js';

export interface AcpAgent {
  /** Saved as the user's choice, so do not change it later. */
  id: string;
  name: string;
  /** Program name, looked up on the user's PATH, or a full path. */
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** What the older `usage` field means for this agent. Leave it out until somebody has checked. */
  usageField?: UsageField;
}

export const ACP_AGENTS: AcpAgent[] = [
  { id: 'hermes', name: 'Hermes', command: 'hermes', args: ['acp'], usageField: 'total' }
];

/** An agent that the user added. `command` is always a full path, so that no other program can take its place. */
export interface AddedAgent extends AcpAgent {
  env: Record<string, string>;
  /**
   * Its entry in the public list, or null for the user's own command. `version` is empty when the program was
   * already on this computer, because then the list does not say which version it is.
   */
  offer: { id: string; version: string } | null;
  report: AgentReport;
}

/** The prefixes keep an added agent from ever replacing one of DRAM's own engines. */
const ADDED_ID = /^(public|own)-[a-z0-9][a-z0-9-]{0,63}$/;
export const publicAgentId = (offerId: string) => `public-${offerId}`;

/** An id for the user's own command, made from its name and not in `taken`. */
export function ownAgentId(name: string, taken: string[]): string {
  const word = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'agent';
  let id = `own-${word}`;
  for (let n = 2; taken.includes(id); n++) id = `own-${word}-${n}`;
  return id;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isWords = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.values(value).every((each) => typeof each === 'string');

/** Reads `addedAgents` from the settings. An entry that is not complete is left out, so it cannot stop DRAM from starting. */
export function readAddedAgents(saved: unknown): AddedAgent[] {
  if (!saved || typeof saved !== 'object') return [];
  return Object.entries(saved as Record<string, any>).flatMap(([id, entry]) => {
    const isWhole = ADDED_ID.test(id) && isText(entry?.name) && isText(entry.command) && path.isAbsolute(entry.command)
      && Array.isArray(entry.args) && entry.args.every((arg: unknown) => typeof arg === 'string') && isWords(entry.env)
      && Array.isArray(entry.report?.signIn);
    if (!isWhole) return [];
    // The id was checked above, so the entry's own words can never name another folder to delete.
    const isPublic = publicAgentId(entry.offer?.id) === id && typeof entry.offer.version === 'string';
    const offer = isPublic ? { id: entry.offer.id, version: entry.offer.version } : null;
    return [{ id, name: entry.name, command: entry.command, args: entry.args, env: entry.env, offer, report: entry.report }];
  });
}
