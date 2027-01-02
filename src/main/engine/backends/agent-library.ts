/**
 * The agents the user can add: lists them, gets them, tests them, and turns one into an engine.
 *
 * Invariants:
 * - Only an agent that just passed its test can be added, and what is saved is exactly what was tested.
 * - Getting, testing and adding are three steps, and the interface asks before each one.
 * - One test or download at a time, and the user can stop it.
 */
import type { AgentLaunch, AgentReport, AgentsView, AgentTarget, InstallProgress, KnownAgent, PublicAgent } from '../../../shared/types/agents.js';
import { ownAgentId, publicAgentId } from './acp-agents.js';
import type { AddedAgent } from './acp-agents.js';
import { describeSource, downloadSize, findDownloaded, installAgent, removeDownloads } from './acp-install.js';
import { probeAgent } from './acp-probe.js';
import { findProgram } from './acp-process.js';
import { listAgentOffers } from './acp-registry.js';
import type { AgentOffer } from './acp-registry.js';
import type { BackendRegistry, GatewayEngine } from './backend-registry.js';

export interface LibraryDeps {
  engines: BackendRegistry;
  createEngine(agent: AddedAgent): GatewayEngine;
  /** The agents that the user added, by id. */
  saved: { get(): AddedAgent[]; set(agents: Record<string, AddedAgent>): Promise<boolean> };
  /** Comes before an agent is gone, so that another one with its id gets nothing of it. */
  beforeRemove?(engineId: string): Promise<void>;
  /** Where DRAM keeps the agents that it got, and its copy of the public list. */
  programsFolder: string;
  cacheFile: string;
  /** An empty folder to start the program in. */
  getStartFolder(agentId: string): Promise<string>;
  onProgress(progress: InstallProgress): void;
  env: NodeJS.ProcessEnv;
  version: string;
  debugLog(...args: any[]): void;
  fetch?: typeof fetch;
  testTimeoutMs?: number;
}

const launchOf = ({ command, args, env }: AddedAgent): AgentLaunch => ({ program: command, args, env });

export class AgentLibrary {
  private deps: LibraryDeps;
  /** The public list as the user last saw it. Tests and downloads use this one, never a newer one. */
  private offers = new Map<string, AgentOffer>();
  private tested: AddedAgent | null = null;
  private job: AbortController | null = null;

  constructor(deps: LibraryDeps) {
    this.deps = deps;
  }

  async list(): Promise<AgentsView> {
    const { cacheFile, env, debugLog, fetch } = this.deps;
    const list = await listAgentOffers({ cacheFile, env, debugLog, fetch });
    this.offers = new Map(list.agents.map((offer) => [offer.id, offer]));
    return {
      known: await this.known(), offers: await Promise.all(list.agents.map((offer) => this.describe(offer))),
      skipped: list.skipped.length, source: list.source, updatedAt: list.updatedAt, error: list.error
    };
  }

  private async known(): Promise<KnownAgent[]> {
    const { engines, saved } = this.deps;
    const added = saved.get();
    return Promise.all(engines.getRegisteredEngines().map(async (engine) => {
      const agent = added.find(({ id }) => id === engine.id);
      return {
        id: engine.id, name: engine.name, isDefault: engine.id === engines.getCurrentEngineId(),
        isAvailable: await engine.isAvailable().catch(() => false),
        added: agent ? { launch: launchOf(agent), version: agent.report.version || agent.offer?.version || null, report: agent.report } : null,
        newer: agent ? this.newerOf(agent) : null
      };
    }));
  }

  /** Null too for an agent that the user installed: DRAM does not know its version, and cannot replace it. */
  private newerOf({ offer }: AddedAgent): KnownAgent['newer'] {
    const listed = offer?.version ? this.offers.get(offer.id) : undefined;
    return listed && listed.version !== offer?.version ? { offerId: listed.id, version: listed.version } : null;
  }

  private async describe(offer: AgentOffer): Promise<PublicAgent> {
    const { id, name, version, description, authors, license, licenseUrl, website, repository } = offer;
    const launch = await this.launchOfOffer(offer);
    return {
      id, name, version, description, authors, license, licenseUrl, website, repository, launch: launch?.launch ?? null,
      isCertain: launch?.isCertain ?? true, source: describeSource(offer, this.deps.programsFolder),
      addedVersion: this.deps.saved.get().find((agent) => agent.offer?.id === id)?.offer?.version ?? null
    };
  }

  /** What DRAM got itself comes first, because that was checked. */
  private async launchOfOffer(offer: AgentOffer): Promise<{ launch: AgentLaunch; isCertain: boolean; version: string } | null> {
    const own = await findDownloaded(offer, this.deps.programsFolder);
    if (own) return { launch: own, isCertain: true, version: offer.version };
    if (!offer.installed) return null;
    const { program, args, env, match } = offer.installed;
    return { launch: { program, args, env }, isCertain: match === 'package', version: '' };
  }

  private offer(offerId: string): AgentOffer {
    const offer = this.offers.get(offerId);
    if (!offer) throw new Error('This agent is not in the public list any more. Open the list again.');
    return offer;
  }

  private async run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.job) throw new Error('DRAM is still busy with another agent. Wait for it, or stop it.');
    const job = new AbortController();
    this.job = job;
    try {
      return await work(job.signal);
    } finally {
      this.job = null;
    }
  }

  stop(): void {
    this.job?.abort();
  }

  /** Finds what would run, without running it. */
  private async prepare(target: AgentTarget): Promise<Omit<AddedAgent, 'report'>> {
    const { env, engines } = this.deps;
    if ('offerId' in target) {
      const offer = this.offer(target.offerId);
      const found = await this.launchOfOffer(offer);
      if (!found) throw new Error(`DRAM did not find the program of ${offer.name}.`);
      const { program, args, env: own } = found.launch;
      return { id: publicAgentId(offer.id), name: offer.name, command: program, args, env: own, offer: { id: offer.id, version: found.version } };
    }
    const program = await findProgram(target.command, env);
    if (!program) throw new Error(`DRAM could not find the program "${target.command}". Give its full path, or a name that works in a terminal.`);
    const id = ownAgentId(target.name, engines.getRegisteredEngines().map((engine) => engine.id));
    return { id, name: target.name, command: program, args: target.args, env: {}, offer: null };
  }

  /** What a test of the user's own command would start, for the user to see first. */
  async resolve(target: AgentTarget): Promise<AgentLaunch> {
    const { command, args, env } = await this.prepare(target);
    return { program: command, args, env };
  }

  test(target: AgentTarget): Promise<AgentReport> {
    this.tested = null;
    return this.run(async (signal) => {
      const agent = await this.prepare(target);
      const report = await this.probe(agent, signal);
      this.tested = { ...agent, report };
      return report;
    });
  }

  private async probe({ id, name, command, args, env: own }: Omit<AddedAgent, 'report'>, signal: AbortSignal, signInWith?: string): Promise<AgentReport> {
    const { env, version, debugLog, getStartFolder, testTimeoutMs } = this.deps;
    return probeAgent({ name, file: command, args, folder: await getStartFolder(id), env: { ...env, ...own } }, { version, debugLog, signal, timeoutMs: testTimeoutMs, signInWith });
  }

  /** Starts an agent that the user added, and lets it sign the user in. It stops again after that. */
  signIn(engineId: string, wayId: string): Promise<AgentReport> {
    return this.run(async (signal) => {
      const find = () => this.deps.saved.get().find(({ id }) => id === engineId);
      const agent = find();
      if (!agent) throw new Error('DRAM can only do this for an agent that you added.');
      const report = await this.probe(agent, signal, wayId);
      // The user may have removed it in the meantime.
      if (find()) await this.save(this.deps.saved.get().map((each) => (each.id === engineId ? { ...each, report } : each)));
      return report;
    });
  }

  /** Adds the agent that was just tested. Returns the id of its engine. */
  async add(): Promise<string> {
    const agent = this.tested;
    if (!agent) throw new Error('Test the agent first.');
    this.tested = null;
    await this.save([...this.deps.saved.get().filter(({ id }) => id !== agent.id), agent]);
    await this.deps.engines.putEngine(this.deps.createEngine(agent));
    if (agent.offer) await this.tidy(agent.offer.id, agent.offer.version);
    return agent.id;
  }

  downloadSize(offerId: string): Promise<number | null> {
    return downloadSize(this.offer(offerId), this.deps.fetch);
  }

  install(offerId: string): Promise<void> {
    return this.run(async (signal) => {
      const { programsFolder, env, onProgress, fetch } = this.deps;
      await installAgent(this.offer(offerId), {
        programsFolder, env, signal, fetch, onProgress: (received, total) => onProgress({ offerId, received, total })
      });
    });
  }

  async remove(engineId: string): Promise<void> {
    const saved = this.deps.saved.get();
    const agent = saved.find(({ id }) => id === engineId);
    if (!agent) throw new Error('Only an agent that you added can be removed.');
    await this.deps.engines.removeEngine(engineId, () => this.deps.beforeRemove?.(engineId));
    await this.save(saved.filter(({ id }) => id !== engineId));
    if (agent.offer) await this.tidy(agent.offer.id);
  }

  private async save(agents: AddedAgent[]): Promise<void> {
    if (!await this.deps.saved.set(Object.fromEntries(agents.map((agent) => [agent.id, agent])))) throw new Error('DRAM could not save your list of agents.');
  }

  /** Old files cost space and nothing else, so a failure is no reason to worry the user. */
  private tidy(offerId: string, keepVersion?: string): Promise<void> {
    return removeDownloads(this.deps.programsFolder, offerId, keepVersion)
      .catch((err) => this.deps.debugLog(`[Agents] Could not delete old files of ${offerId}:`, err.message));
  }
}
