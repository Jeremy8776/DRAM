/**
 * Runs any agent that speaks ACP (Agent Client Protocol, v1) over stdio.
 * https://agentclientprotocol.com
 *
 * Invariants:
 * - One process per agent, one ACP session per DRAM chat, and one turn at a time in each chat.
 * - A permission request is answered "no" unless the user says yes while the turn is still running.
 * - The program starts in an empty folder of DRAM's own. The user's folder goes along with each session,
 *   which ACP says an agent must use, and only after the folder was checked.
 * - DRAM offers the agent no file or terminal access of its own. Every such request is refused.
 * - What an agent says after its turn is shown, but it gets no permission outside a turn.
 *
 * ACP v2 ends a turn with a `state_update` instead of the prompt's reply, and replaces
 * `session/load` with `session/resume`. This asks for v1 and refuses anything else.
 */
import { randomUUID } from 'crypto';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import type { SessionInfo } from '../../../shared/types/session-info.js';
import type { AcpAgent } from './acp-agents.js';
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { isLateWork, LateTurn } from './acp-late-turn.js';
import { permissionOutcome, permissionQuestion } from './acp-permission.js';
import type { PermissionQuestion } from './acp-permission.js';
import type { FolderGuard } from './folder-check.js';
import { findProgram, killTree, startProgram, stopProgram } from './acp-process.js';
import { METHOD_NOT_FOUND, RpcConnection, RpcError } from './acp-rpc.js';
import { buildPrompt, MAX_TRANSCRIPT, newSession, remember } from './acp-session.js';
import type { Session } from './acp-session.js';
import { describeInfo, optionRequest, optionWasSet, readSetup, reduceInfo } from './acp-session-info.js';
import type { AgentInfo } from './acp-session-info.js';
import { addToTranscript, failTurn, finishTurn, mergeToolCall, noteFrame, readUsage, startTurn, translateUpdate, turnUsage } from './acp-translate.js';
import type { ChatFrame } from './acp-translate.js';
import { TurnQueue } from './turn-queue.js';

const PROTOCOL_VERSION = 1;
const AUTH_REQUIRED = -32000;
const NOT_FOUND = -32002;
const START_TIMEOUT_MS = 60_000;
const SESSION_TIMEOUT_MS = 120_000;
/** An agent that ignores a cancel must not block the chat for good. */
const CANCEL_TIMEOUT_MS = 10_000;
/** How long an agent that works after its turn may be silent before its message counts as finished. */
const LATE_QUIET_MS = 5_000;

export interface AcpDeps {
  send(channel: 'socket:data' | 'socket:status', data: unknown): void;
  /** Resolves to the answer the user pressed, or null for none. Must settle when `signal` aborts. */
  askUser(question: PermissionQuestion & { sessionKey: string }, signal: AbortSignal): Promise<string | null>;
  /** An empty folder to start the program in. */
  getStartFolder(): Promise<string>;
  getWorkingFolder(sessionKey: string): Promise<string>;
  folderGuard: FolderGuard;
  /** Remembers which agent session belongs to which chat, so that a chat survives a restart. */
  savedSessions: { get(sessionKey: string): string | null; set(sessionKey: string, sessionId: string | null): Promise<unknown> };
  /** The agent gave the chat a title. */
  nameChat(sessionKey: string, title: string): void;
  env: NodeJS.ProcessEnv;
  version: string;
  debugLog(...args: any[]): void;
  cancelTimeoutMs?: number;
  lateQuietMs?: number;
}

interface Running {
  child: ChildProcessWithoutNullStreams;
  rpc: RpcConnection;
  capabilities: any;
}

export class AcpBackend implements GatewayEngine {
  id: string;
  name: string;
  tier: BackendTier = 'universal-runner';

  private agent: AcpAgent;
  private deps: AcpDeps;
  private child: ChildProcessWithoutNullStreams | null = null;
  private running: Running | null = null;
  private starting: Promise<void> | null = null;
  /** Counts shutdowns, so that a start still looking for the program notices one and gives up. */
  private stops = 0;
  private sessions = new Map<string, Promise<Session>>();
  private sessionsById = new Map<string, Session>();
  /** Withdraws the question about a folder, for each chat that waits for its answer. */
  private openings = new Map<string, AbortController>();
  private turns = new TurnQueue();

  constructor(agent: AcpAgent, deps: AcpDeps) {
    this.agent = agent;
    this.id = agent.id;
    this.name = agent.name;
    this.deps = deps;
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(await findProgram(this.agent.command, this.deps.env));
  }

  async initialize(): Promise<void> {
    if (this.running) return;
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  async shutdown(): Promise<void> {
    this.stops++;
    const child = this.child;
    if (!child) return;
    this.detach(child, new Error(`${this.name} was stopped.`));
    await stopProgram(child);
  }

  forceStop(): void {
    if (this.child) killTree(this.child);
  }

  isConnected(): boolean {
    return this.running !== null;
  }

  getCapabilities() {
    return { usesFolder: true, sendsInfo: true };
  }

  async getModels(): Promise<ModelInfo[]> {
    return [];
  }

  async executeRequest(request: any, respond: EngineResponder): Promise<void> {
    const params = request.params || {};
    switch (request.method) {
      case 'chat.send': {
        const runId = String(params.idempotencyKey || randomUUID());
        respond(true, { runId, status: 'started' });
        const sessionKey = String(params.sessionKey);
        void this.turns.add(sessionKey, (isCancelled) => this.runTurn(sessionKey, runId, params, isCancelled));
        return;
      }
      case 'chat.abort':
        await this.cancel(String(params.sessionKey));
        respond(true, { ok: true });
        return;
      case 'chat.history':
        respond(true, await this.getHistory(String(params.sessionKey), Number(params.limit) || MAX_TRANSCRIPT));
        return;
      case 'chat.info': {
        // Opening the chat starts the agent in the user's folder, so this only tells what is known.
        const sessionKey = String(params.sessionKey);
        const session = this.findSession(sessionKey);
        respond(true, { sessionKey, engineId: this.id, info: session && this.describe(session) });
        return;
      }
      case 'chat.setOption':
        respond(true, await this.setOption(String(params.sessionKey), params.optionId, params.value));
        return;
      case 'sessions.reset':
        await this.resetSession(String(params.key));
        respond(true, { ok: true });
        return;
      default:
        respond(false, undefined, { code: 'UNSUPPORTED', message: `Unknown method: ${this.name} has no ${request.method}` });
    }
  }

  // ---- Process ------------------------------------------------------------

  private async start(): Promise<void> {
    const { stops } = this;
    const program = await findProgram(this.agent.command, this.deps.env);
    if (!program) throw new Error(`${this.name} is not installed. DRAM could not find "${this.agent.command}".`);

    const folder = await this.deps.getStartFolder();
    if (this.stops !== stops) throw new Error(`${this.name} was stopped.`);
    const child = startProgram(program, this.agent.args, folder, this.deps.env);
    this.child = child;
    let lastError = '';
    child.stderr.on('data', (chunk) => { lastError = `${lastError}${chunk}`.slice(-2000); });

    const rpc = new RpcConnection(child.stdout, child.stdin, {
      onRequest: (method, params, signal) => this.onAgentRequest(method, params, signal),
      onNotification: (method, params) => { if (method === 'session/update') this.onUpdate(params); },
      debugLog: this.deps.debugLog
    });
    const onEnd = (reason: string) => {
      const detail = lastError.trim().split('\n').pop()?.trim().slice(0, 300);
      const error = new Error(`${this.name} ${reason}${detail ? `: ${detail}` : '.'}`);
      rpc.close(error);
      this.detach(child, error);
    };
    child.on('error', (err) => onEnd(`could not start (${err.message})`));
    // `close` comes after all output is read, so a last reply is not lost.
    child.on('close', (code) => onEnd(`stopped unexpectedly (code ${code})`));

    try {
      const hello = await rpc.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'dram-desktop', title: 'DRAM', version: this.deps.version }
      }, START_TIMEOUT_MS);
      if (hello?.protocolVersion !== PROTOCOL_VERSION) {
        throw new Error(`${this.name} uses ACP version ${hello?.protocolVersion}. DRAM supports version ${PROTOCOL_VERSION}.`);
      }
      if (this.child !== child) throw new Error(`${this.name} was stopped.`);
      this.running = { child, rpc, capabilities: hello.agentCapabilities || {} };
      this.deps.debugLog(`[ACP] ${this.id} is ready`);
    } catch (err) {
      if (this.child === child) this.child = null;
      rpc.close(err);
      await stopProgram(child);
      throw err;
    }
  }

  /** Forgets a process that ended or is about to. Safe to call twice. */
  private detach(child: ChildProcessWithoutNullStreams, reason: Error): void {
    if (this.child !== child) return;
    this.child = null;
    const running = this.running;
    this.running = null;
    for (const session of this.sessionsById.values()) {
      this.dropQuestions(session);
      session.late?.end();
    }
    for (const opening of this.openings.values()) opening.abort();
    this.sessions.clear();
    this.sessionsById.clear();
    if (!running) return;
    running.rpc.close(reason);
    this.deps.debugLog(`[ACP] ${this.id} disconnected`);
    this.deps.send('socket:status', 'disconnected');
  }

  private connection(): Running {
    if (!this.running) throw new Error(`${this.name} is not running.`);
    return this.running;
  }

  // ---- Sessions -----------------------------------------------------------

  private getSession(sessionKey: string): Promise<Session> {
    let session = this.sessions.get(sessionKey);
    if (!session) {
      session = this.openSession(sessionKey);
      this.sessions.set(sessionKey, session);
      session.catch(() => { if (this.sessions.get(sessionKey) === session) this.sessions.delete(sessionKey); });
    }
    return session;
  }

  private async openSession(sessionKey: string): Promise<Session> {
    const where = { cwd: await this.openFolder(sessionKey), mcpServers: [] };
    const { rpc, capabilities } = this.connection();
    const savedId = this.deps.savedSessions.get(sessionKey);
    // `session/load` replays the conversation, so it is better than `session/resume`.
    const canLoad = Boolean(capabilities.loadSession);
    const reopen = canLoad ? 'session/load' : capabilities.sessionCapabilities?.resume ? 'session/resume' : null;

    if (savedId && reopen) {
      const session = this.trackSession(savedId, sessionKey, { transcript: canLoad ? [] : null, loading: true });
      try {
        const result = await rpc.request(reopen, { sessionId: savedId, ...where }, SESSION_TIMEOUT_MS);
        if (result) {
          this.setInfo(session, readSetup(session.info, result));
          return session;
        }
      } catch (err) {
        if (err.code !== NOT_FOUND) {
          this.sessionsById.delete(savedId);
          if (err.code === AUTH_REQUIRED) throw err;
          throw new Error(`${this.name} could not reopen this chat: ${err.message}. Clear the chat to start again.`);
        }
      } finally {
        session.loading = false;
      }
      this.sessionsById.delete(savedId);
      this.deps.debugLog(`[ACP] ${this.id} no longer has the saved session, starting a new one`);
    }

    const result = await rpc.request('session/new', where, SESSION_TIMEOUT_MS);
    if (!result?.sessionId) throw new Error(`${this.name} did not start a session.`);
    const session = this.trackSession(result.sessionId, sessionKey, { transcript: [], usage: { inputTokens: 0, outputTokens: 0, cost: null } });
    this.setInfo(session, readSetup(session.info, result));
    await this.deps.savedSessions.set(sessionKey, session.id);
    if (savedId) this.emit([noteFrame(sessionKey, `${this.name} no longer remembers this chat. It starts again from here, and does not know what was said above.`)]);
    return session;
  }

  /** The chat's folder. Throws when the user does not want an agent in it. */
  private async openFolder(sessionKey: string): Promise<string> {
    const folder = await this.deps.getWorkingFolder(sessionKey);
    const opening = new AbortController();
    this.openings.set(sessionKey, opening);
    try {
      const ask = (question: PermissionQuestion) => this.deps.askUser({ ...question, sessionKey }, opening.signal).catch((err) => {
        this.deps.debugLog('[ACP] No answer about a folder, so it was not opened:', err.message);
        return null;
      });
      if (await this.deps.folderGuard.allow(folder, this.name, ask, opening.signal)) return folder;
    } finally {
      this.openings.delete(sessionKey);
    }
    throw new Error(`${this.name} did not open this chat's folder, because you did not choose to open it. Send the message again to see its files once more.`);
  }

  private trackSession(id: string, sessionKey: string, known: Partial<Session>): Session {
    const session = newSession(id, sessionKey, known);
    this.sessionsById.set(id, session);
    return session;
  }

  private async resetSession(sessionKey: string): Promise<void> {
    await this.cancel(sessionKey);
    const session = await this.sessions.get(sessionKey)?.catch(() => null);
    this.sessions.delete(sessionKey);
    if (session) {
      session.late?.end();
      this.sessionsById.delete(session.id);
      this.sendInfo(sessionKey, null);
    }
    await this.deps.savedSessions.set(sessionKey, null);
    if (session && this.running?.capabilities.sessionCapabilities?.close) {
      this.running.rpc.request('session/close', { sessionId: session.id }, SESSION_TIMEOUT_MS)
        .catch((err) => this.deps.debugLog(`[ACP] ${this.id} could not close a session:`, err.message));
    }
  }

  private async getHistory(sessionKey: string, limit: number) {
    if (!this.sessions.has(sessionKey) && !this.deps.savedSessions.get(sessionKey)) return { sessionKey, messages: [] };
    await this.initialize();
    const { transcript } = await this.getSession(sessionKey);
    // Without `messages` the interface keeps what it shows now.
    return transcript ? { sessionKey, messages: transcript.slice(-limit).map(({ role, content }) => ({ role, content })) } : { sessionKey };
  }

  // ---- What the agent says about itself -------------------------------------

  private findSession(sessionKey: string): Session | null {
    return [...this.sessionsById.values()].find(({ key }) => key === sessionKey) ?? null;
  }

  private describe({ info }: Session): SessionInfo {
    return describeInfo(info, Boolean(this.running?.capabilities.promptCapabilities?.image));
  }

  private sendInfo(sessionKey: string, info: SessionInfo | null): void {
    this.emit([{ type: 'event', event: 'session', payload: { sessionKey, engineId: this.id, info } }]);
  }

  private setInfo(session: Session, info: AgentInfo): void {
    if (info === session.info) return;
    const isNewTitle = info.title !== null && info.title !== session.info.title;
    session.info = info;
    this.sendInfo(session.key, this.describe(session));
    if (isNewTitle) this.deps.nameChat(session.key, info.title!);
  }

  private async setOption(sessionKey: string, optionId: string, value: string | boolean) {
    const session = this.findSession(sessionKey);
    if (!session) throw new Error(`${this.name} has not opened this chat yet. Send a message first.`);
    const { method, params } = optionRequest(session.info, session.id, optionId, value);
    const result = await this.connection().rpc.request(method, params, SESSION_TIMEOUT_MS);
    this.setInfo(session, optionWasSet(session.info, optionId, value, result));
    return { sessionKey, engineId: this.id, info: this.describe(session) };
  }

  // ---- Turns --------------------------------------------------------------

  /** Never rejects: a failure is shown in the chat. */
  private async runTurn(sessionKey: string, runId: string, params: any, isCancelled: () => boolean): Promise<void> {
    const started = startTurn(runId, sessionKey);
    this.emit(started.frames);
    let session: Session | null = null;
    try {
      if (!isCancelled()) await this.initialize();
      if (!isCancelled()) session = await this.getSession(sessionKey);
      if (isCancelled() || !session) {
        this.emit(finishTurn(started.turn, 'cancelled'));
        return;
      }
      const { rpc, capabilities } = this.connection();
      const prompt = buildPrompt(params, capabilities.promptCapabilities || {}, this.name);
      const active = session;
      active.late?.end();
      active.turn = started.turn;
      active.isMuted = false;
      const cancelled = new Promise<any>((resolve) => { active.cancelTurn = () => resolve({ stopReason: 'cancelled' }); });
      const result = await Promise.race([rpc.request('session/prompt', { sessionId: active.id, prompt }), cancelled]);

      const turn = active.turn;
      this.emit(finishTurn(turn, result?.stopReason || 'end_turn', this.usageFields(active, result)));
      remember(active, 'user', String(params.message || ''));
      remember(active, 'assistant', turn.text);
    } catch (err) {
      const turn = session?.turn || started.turn;
      this.emit(isCancelled() ? finishTurn(turn, 'cancelled') : failTurn(turn, this.explain(err)));
    } finally {
      if (session) {
        session.lastTools = session.turn?.tools ?? {};
        session.isMuted = session.isMuted || session.cancelling;
        session.turn = null;
        session.cancelTurn = null;
        session.cancelling = false;
        this.dropQuestions(session);
      }
    }
  }

  private async cancel(sessionKey: string): Promise<void> {
    this.turns.cancel(sessionKey);
    this.openings.get(sessionKey)?.abort();
    const session = await this.sessions.get(sessionKey)?.catch(() => null);
    const stopWaiting = session?.cancelTurn;
    if (!session?.turn || !stopWaiting) return;
    session.cancelling = true;
    this.dropQuestions(session);
    this.running?.rpc.notify('session/cancel', { sessionId: session.id });
    setTimeout(stopWaiting, this.deps.cancelTimeoutMs ?? CANCEL_TIMEOUT_MS).unref();
  }

  private usageFields(session: Session, result: any): Record<string, any> {
    if (!result?.usage) return {};
    const total = readUsage(result.usage, session.cost);
    const usage = turnUsage(session.usage, total);
    session.usage = total;
    return usage ? { usage, meta: { model: this.describe(session).model?.id || this.name } } : {};
  }

  private explain(err: any): string {
    return err.code === AUTH_REQUIRED
      ? `${this.name} needs you to sign in. Set it up in its own app or terminal, then try again. (${err.message})`
      : err.message;
  }

  private emit(frames: ChatFrame[]): void {
    for (const frame of frames) this.deps.send('socket:data', frame);
  }

  // ---- Messages from the agent ---------------------------------------------

  private onUpdate(params: any): void {
    const session = this.sessionsById.get(params?.sessionId);
    const update = params?.update;
    if (!session || !update) return;
    if (update.sessionUpdate === 'usage_update' && update.cost?.currency === 'USD') session.cost = Number(update.cost.amount) || 0;
    const info = reduceInfo(session.info, update);
    if (info !== session.info) {
      this.setInfo(session, info);
    } else if (session.loading) {
      if (session.transcript) session.transcript = addToTranscript(session.transcript, update);
    } else if (session.turn) {
      const { turn, frames } = translateUpdate(session.turn, update);
      session.turn = turn;
      this.emit(frames);
    } else if (!session.isMuted) {
      if (isLateWork(update)) session.late ??= this.startLateTurn(session);
      session.late?.add(update);
    }
  }

  private startLateTurn(session: Session): LateTurn {
    return new LateTurn(session.key, session.lastTools, {
      emit: (frames) => this.emit(frames),
      quietMs: this.deps.lateQuietMs ?? LATE_QUIET_MS,
      onEnd: (text) => {
        session.late = null;
        remember(session, 'assistant', text);
      }
    });
  }

  private async onAgentRequest(method: string, params: any, signal: AbortSignal): Promise<any> {
    if (method !== 'session/request_permission') throw new RpcError(METHOD_NOT_FOUND, `DRAM does not support ${method}`);

    const session = this.sessionsById.get(params?.sessionId);
    const options = Array.isArray(params?.options) ? params.options : [];
    const call = mergeToolCall(session?.turn?.tools[params?.toolCall?.toolCallId], params?.toolCall);
    const question = permissionQuestion(this.name, call, options);
    const cancelled = { outcome: { outcome: 'cancelled' } };
    if (!session?.turn || session.cancelling) return cancelled;
    if (!question) return permissionOutcome(null, options);

    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener('abort', stop, { once: true });
    session.questions.add(controller);
    try {
      const choice = await this.deps.askUser({ ...question, sessionKey: session.turn.sessionKey }, controller.signal).catch((err) => {
        this.deps.debugLog(`[ACP] No answer to a permission request, so it was refused:`, err.message);
        return null;
      });
      return controller.signal.aborted ? cancelled : permissionOutcome(choice, options);
    } finally {
      session.questions.delete(controller);
    }
  }

  private dropQuestions(session: Session): void {
    for (const controller of session.questions) controller.abort();
  }
}
