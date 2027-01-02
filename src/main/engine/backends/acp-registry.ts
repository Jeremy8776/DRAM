/**
 * Lists the agents on offer in the public ACP registry, and which of them are already installed.
 *
 * Invariants:
 * - Being listed here does not make an agent an engine. `acp-agents.ts` holds those.
 * - Nothing is installed or started. Ask the user before doing either with what this returns.
 * - It never throws. Offline, it returns the last list that worked and says why it is not fresh.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { findInstalled } from './acp-installed.js';
import type { InstalledAgent } from './acp-installed.js';
import { parseRegistry } from './acp-registry-format.js';
import type { RegistryAgent, SkippedEntry } from './acp-registry-format.js';

export const REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
const TIMEOUT_MS = 10_000;
/** The real file was 77 KB on 01/01/2027. */
const MAX_BYTES = 5 * 1024 * 1024;

export interface AgentOffer extends RegistryAgent {
  installed: InstalledAgent | null;
}

export interface AgentOffers {
  agents: AgentOffer[];
  /** Entries DRAM did not understand or refused, and why. */
  skipped: SkippedEntry[];
  /** `saved` is the last list that worked. `none` means that there is no list at all. */
  source: 'live' | 'saved' | 'none';
  /** When the list was downloaded, as an ISO date. */
  updatedAt: string | null;
  /** Why the list is not live. */
  error: string | null;
}

export interface RegistryDeps {
  /** Where the last good list is kept. */
  cacheFile: string;
  /** The user's own environment, whose PATH is searched for installed agents. */
  env: NodeJS.ProcessEnv;
  debugLog: (message: string) => void;
  fetch?: typeof fetch;
}

async function download(fetchFile: typeof fetch): Promise<string> {
  let status: number;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    const response = await fetchFile(REGISTRY_URL, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = response.status;
    // Leaving the loop early also stops the download.
    for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) break;
      chunks.push(chunk);
    }
  } catch (err: any) {
    throw new Error(`The agent registry could not be reached (${err?.cause?.code || err?.message || err}).`);
  }
  if (status !== 200) throw new Error(`The agent registry answered with an error (${status}).`);
  if (size > MAX_BYTES) throw new Error('The agent registry is too large to be right.');
  return Buffer.concat(chunks).toString('utf8');
}

/** Written beside the real file first, so that a crash cannot leave half a list. */
async function save(file: string, text: string): Promise<void> {
  const draft = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(draft, text);
    await fs.rename(draft, file);
  } finally {
    await fs.rm(draft, { force: true }).catch(() => undefined);
  }
}

type RegistryList = Omit<AgentOffers, 'agents'> & { agents: RegistryAgent[] };

async function load({ cacheFile, debugLog, fetch: fetchFile = fetch }: RegistryDeps): Promise<RegistryList> {
  let error: string;
  try {
    const text = await download(fetchFile);
    const list = parseRegistry(text);
    await save(cacheFile, text).catch((err) => debugLog(`[Registry] Could not save the agent list: ${err.message}`));
    return { ...list, source: 'live', updatedAt: new Date().toISOString(), error: null };
  } catch (err) {
    error = (err as Error).message;
    debugLog(`[Registry] ${error}`);
  }
  try {
    // Read with the same checks as a download: anything can write to a file.
    const [text, { mtime }] = await Promise.all([fs.readFile(cacheFile, 'utf8'), fs.stat(cacheFile)]);
    return { ...parseRegistry(text), source: 'saved', updatedAt: mtime.toISOString(), error };
  } catch {
    return { agents: [], skipped: [], source: 'none', updatedAt: null, error };
  }
}

export async function listAgentOffers(deps: RegistryDeps): Promise<AgentOffers> {
  const list = await load(deps);
  for (const { entry, reason } of list.skipped) deps.debugLog(`[Registry] Skipped ${entry}: ${reason}`);
  const agents = await Promise.all(list.agents.map(async (agent) => ({ ...agent, installed: await findInstalled(agent, deps.env) })));
  return { ...list, agents };
}
