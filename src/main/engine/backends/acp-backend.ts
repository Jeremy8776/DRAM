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
 * - What an agent says after its turn is shown, but it gets no permission outside a turn. One that shows its subagents
 *   may ask, because those work on after the turn and report back.
 */
import { randomUUID } from 'crypto';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import { hasLasting } from '../../../shared/message-parts.js';
import type { AgentChatList } from '../../../shared/types/chat.js';
import { isCommand } from '../../brain/chat-brief.js';
import { hideIn } from '../../hide-in.js';
import { turnEnd } from '../../checks/turn-hooks.js';
import type { AcpAgent } from './acp-agents.js';
import { ChatInfos } from './acp-chat-info.js';
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { connectAgent } from './acp-connect.js';
import type { AcpDeps } from './acp-deps.js';
import { isLateWork, LateTurn } from './acp-late-turn.js';
import { noticeFrames } from './acp-notice.js';
import { AUTH_REQUIRED, openSession, SESSION_TIMEOUT_MS } from './acp-open-session.js';
import { Openings } from './acp-opening.js';
import { applyRecord, isRecordUpdate, recordFrame } from './acp-record.js';
import { askToSignIn, readSignInWays, signInText } from './acp-report.js';
import { askPermission, dropQuestions } from './acp-requests.js';
import type { Asker } from './acp-requests.js';
import { findProgram, killTree, stopProgram } from './acp-process.js';
import { METHOD_NOT_FOUND, RpcError } from './acp-rpc.js';
import type { RpcConnection } from './acp-rpc.js';
import { buildPrompt, isOver, liveReply, MAX_TRANSCRIPT, newSession, remember, repliesOf } from './acp-session.js';
import type { Session } from './acp-session.js';
import { canListSessions, listSessions } from './acp-session-list.js';
import { reduceInfo } from './acp-session-info.js';
import { busySubagents, Subagents } from './acp-subagents.js';
import { failTurn, finishTurn, noteFrame, startTurn, translateUpdate } from './acp-translate.js';
import type { ChatFrame } from './acp-translate.js';
import { endUsage, reduceUsage, startUsage } from './acp-usage.js';
import { AgentMemory } from './agent-memory.js';
import { TurnQueue } from './turn-queue.js';

/** An agent that ignores a cancel must not block the chat for good. */
const CANCEL_TIMEOUT_MS = 10_000;
/** How long an agent that works after its turn may be silent before its message counts as finished. */
const LATE_QUIET_MS = 5_000;

interface Running {
  child: ChildProcessWithoutNullStreams;
  rpc: RpcConnection;
  capabilities: any;
  /** How to sign in, in the agent's own words. */
  signIn: string;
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
  private openings: Openings;
  private subagents: Subagents;
  private infos: ChatInfos;
  private turns = new TurnQueue();

  constructor(agent: AcpAgent, deps: AcpDeps) {
    this.agent = agent;
    this.id = agent.id;
    this.name = agent.name;
    this.deps = deps;
    this.openings = new Openings(agent.name, deps);
    this.infos = new ChatInfos({
      id: agent.id,
      name: agent.name,
      memory: deps.memory ?? new AgentMemory(),
      readsImages: () => this.readsImages(),
      emit: (frames) => this.emit(frames),
      nameChat: (sessionKey, title) => deps.nameChat(sessionKey, title),
      request: (method, params) => this.connection().rpc.request(method, params, SESSION_TIMEOUT_MS)
    });
    this.subagents = new Subagents({
      agentName: agent.name,
      emit: (frames) => this.emit(frames),
      begin: (root) => (root.late ??= this.startLateTurn(root)).turn,
      onNews: (root) => this.watchSubagents(root)
    });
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

  isBusy = (): boolean => this.turns.isBusy || [...this.sessionsById.values()].some(({ late }) => late);

  getCapabilities() {
    return { usesFolder: true, sendsInfo: true, tools: 'shared' as const, canReview: true, takesKeys: true, rules: 'shared' as const, skills: 'shared' as const, memory: 'shared' as const, listsChats: canListSessions(this.running?.capabilities), readsImages: this.readsImages() };
  }

  private readsImages = (): boolean | null => (this.running ? Boolean(this.running.capabilities.promptCapabilities?.image) : null);

  /** Names the folder to the agent, but opens nothing in it. */
  async listOwnChats(folder: string): Promise<AgentChatList> {
    const { rpc, capabilities } = this.connection();
    if (!canListSessions(capabilities)) throw new Error(`${this.name} cannot list its chats.`);
    return listSessions(rpc, folder, this.deps.savedSessions.ids());
  }

  /** The agent is asked for the chat when DRAM shows it, in the same way as for any saved chat. */
  async adoptChat(chatId: string, ownId: string): Promise<{ tellsHistory: boolean }> {
    await this.deps.savedSessions.set(chatId, ownId);
    return { tellsHistory: Boolean(this.connection().capabilities.loadSession) };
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
        respond(true, this.infos.tell(sessionKey, this.findSession(sessionKey), this.isSaved(sessionKey)));
        return;
      }
      case 'chat.stopChild': {
        this.subagents.stop(this.findSession(String(params.sessionKey)), params.childId);
        this.connection().rpc.notify('session/cancel', { sessionId: params.childId });
        respond(true, { ok: true });
        return;
      }
      case 'chat.setOption': {
        const sessionKey = String(params.sessionKey);
        // A chat that is being opened gets it as soon as it is open.
        const session = await this.sessions.get(sessionKey)?.catch(() => null) ?? null;
        respond(true, await this.infos.setOption(sessionKey, session, this.isSaved(sessionKey), params.optionId, params.value));
        return;
      }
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
    const { name, args } = this.agent;
    const { child, rpc, hello } = connectAgent({ name, args, file: program, folder, env: { ...this.deps.env, ...this.agent.env, ...this.deps.takeKeys?.() } }, {
      onRequest: (method, params, signal) => this.onAgentRequest(method, params, signal),
      onNotification: (method, params) => { if (method === 'session/update') this.onUpdate(params); },
      onEnd: (error) => this.detach(child, error),
      hide: this.hide,
      version: this.deps.version,
      debugLog: this.deps.debugLog
    });
    this.child = child;
    try {
      const { agentCapabilities, authMethods } = await hello;
      if (this.child !== child) throw new Error(`${this.name} was stopped.`);
      this.running = { child, rpc, capabilities: agentCapabilities || {}, signIn: signInText(readSignInWays(authMethods)) };
      this.deps.debugLog(`[ACP] ${this.id} is ready`);
    } catch (err) {
      if (this.child === child) this.child = null;
      throw err;
    }
  }

  /** Forgets a process that ended or is about to. Safe to call twice. */
  private detach(child: ChildProcessWithoutNullStreams, reason: Error): void {
    if (this.child !== child) return;
    this.child = null;
    const running = this.running;
    this.running = null;
    this.subagents.lose();
    for (const session of this.sessionsById.values()) {
      dropQuestions(session.questions);
      session.late?.end();
    }
    this.openings.cancelAll();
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
    const savedId = this.deps.savedSessions.get(sessionKey);
    const tell = (remark: string) => this.emit([noteFrame(sessionKey, remark)]);
    const { where, brief } = await this.openings.prepare(sessionKey, !savedId, this.connection().capabilities, tell);
    const { rpc, capabilities } = this.connection();
    const { session, isNew } = await openSession({
      name: this.name, rpc, capabilities, where, savedId, tell,
      track: (id, known) => this.trackSession(id, sessionKey, known),
      forget: (opened) => this.forgetSession(opened),
      setInfo: (opened, info) => this.infos.set(opened, info),
      save: (id) => this.deps.savedSessions.set(sessionKey, id),
      debugLog: this.deps.debugLog
    });
    if (isNew) session.brief = brief;
    await this.infos.settle(session, isNew);
    return session;
  }

  private trackSession(id: string, sessionKey: string, known: Partial<Session>): Session {
    const session = newSession(id, sessionKey, known);
    this.sessionsById.set(id, session);
    return session;
  }

  private forgetSession(session: Session): void {
    this.subagents.forget(session);
    this.sessionsById.delete(session.id);
  }

  private async resetSession(sessionKey: string): Promise<void> {
    await this.cancel(sessionKey);
    const session = await this.sessions.get(sessionKey)?.catch(() => null);
    this.sessions.delete(sessionKey);
    if (session) {
      session.late?.end();
      this.forgetSession(session);
      // The end of its last turn must not bring back what is forgotten here.
      session.isReady = false;
    }
    this.infos.forget(sessionKey);
    await this.deps.savedSessions.set(sessionKey, null);
    if (session && this.running?.capabilities.sessionCapabilities?.close) {
      this.running.rpc.request('session/close', { sessionId: session.id }, SESSION_TIMEOUT_MS)
        .catch((err) => this.deps.debugLog(`[ACP] ${this.id} could not close a session:`, err.message));
    }
  }

  private async getHistory(sessionKey: string, limit: number) {
    if (!this.sessions.has(sessionKey) && !this.deps.savedSessions.get(sessionKey)) return { sessionKey, messages: [] };
    await this.initialize();
    const { transcript, isWhole } = await this.getSession(sessionKey);
    // Without `messages` the interface keeps what it shows now.
    return isWhole ? { sessionKey, messages: hideIn(transcript.slice(-limit), this.hide) } : { sessionKey };
  }

  /** True when the agent has this chat, also when it is not open now. */
  private isSaved = (sessionKey: string): boolean => this.deps.savedSessions.get(sessionKey) !== null;

  private findSession = (sessionKey: string): Session | null => [...this.sessionsById.values()].find(({ key }) => key === sessionKey) ?? null;

  // ---- Turns --------------------------------------------------------------

  /** Never rejects: a failure is shown in the chat. */
  private async runTurn(sessionKey: string, runId: string, params: any, isCancelled: () => boolean): Promise<void> {
    const started = startTurn(runId, sessionKey);
    this.emit(started.frames);
    let session: Session | null = null;
    let stopReason = '';
    try {
      if (!isCancelled()) await this.initialize();
      if (!isCancelled()) session = await this.getSession(sessionKey);
      const news = session && await this.deps.toolServers.news(sessionKey);
      if (news) this.emit([noteFrame(sessionKey, news)]);
      if (isCancelled() || !session) {
        this.emit(finishTurn(started.turn, 'cancelled'));
        return;
      }
      const { problem } = session;
      session.problem = '';
      if (problem) throw new Error(problem);
      const { rpc, capabilities } = this.connection();
      const prompt = buildPrompt(params, capabilities.promptCapabilities || {}, this.name, session.brief);
      const active = session;
      active.isPreparing = true;
      active.late?.end();
      await this.deps.turnRecorder?.before(sessionKey, runId, isCancelled);
      if (isCancelled()) return this.emit(finishTurn(started.turn, 'cancelled'));
      active.turn = started.turn;
      active.usage = startUsage(active.usage);
      active.isMuted = false;
      const cancelled = new Promise<any>((resolve) => { active.cancelTurn = () => resolve({ stopReason: 'cancelled' }); });
      const result = await Promise.race([rpc.request('session/prompt', { sessionId: active.id, prompt }), cancelled]);

      if (!isCommand(String(params.message || ''))) active.brief = '';
      const { turn } = active;
      stopReason = result?.stopReason || 'end_turn';
      this.emit(finishTurn(turn, stopReason, this.usageFields(active, result)));
      remember(active, 'user', String(params.message || ''));
      remember(active, 'assistant', turn.text, turn);
    } catch (err) {
      const turn = session?.turn || started.turn;
      this.emit(isCancelled() ? finishTurn(turn, 'cancelled') : failTurn(turn, this.explain(err)));
      if (session && hasLasting(turn.parts)) remember(session, 'assistant', turn.text, turn);
    } finally {
      const helpers = busySubagents(session?.turn ?? {});
      if (session) {
        session.lastTools = session.turn?.tools ?? {};
        session.isMuted = session.isMuted || session.cancelling;
        session.turn = null;
        session.cancelTurn = null;
        session.cancelling = false;
        session.isPreparing = false;
        dropQuestions(session.questions);
        this.infos.keep(session);
      }
      await this.deps.turnRecorder?.after(runId, turnEnd(isCancelled() ? 'cancelled' : stopReason, [...Object.keys(session?.lastTools ?? {}), ...helpers]));
      if (session) this.watchSubagents(session);
    }
  }

  private async cancel(sessionKey: string): Promise<void> {
    this.turns.cancel(sessionKey);
    this.openings.cancel(sessionKey);
    const session = await this.sessions.get(sessionKey)?.catch(() => null);
    const stopWaiting = session?.cancelTurn;
    if (!session) return;
    if (!session.turn || !stopWaiting) {
      // Only an agent that shows its subagents says that it can be stopped outside a turn.
      if (!this.subagents.has(session)) return;
      session.isMuted = true;
      dropQuestions(session.questions);
      this.running?.rpc.notify('session/cancel', { sessionId: session.id });
      return;
    }
    session.cancelling = true;
    dropQuestions(session.questions);
    this.running?.rpc.notify('session/cancel', { sessionId: session.id });
    setTimeout(stopWaiting, this.deps.cancelTimeoutMs ?? CANCEL_TIMEOUT_MS).unref();
  }

  /** `usage` is null when the agent does not say what the turn used, so that nobody reads it as nothing. */
  private usageFields(session: Session, result: any): Record<string, any> {
    const { log, usage } = endUsage(session.usage, result, this.agent.usageField);
    session.usage = log;
    return usage ? { usage, meta: { model: this.infos.describe(session).model?.id || this.name } } : { usage };
  }

  private explain(err: any): string {
    return err.code === AUTH_REQUIRED ? askToSignIn(this.name, this.running?.signIn, err.message) : err.message;
  }

  private hide = (text: string): string => this.deps.toolServers.hide(this.deps.hideKeys?.(text) ?? text);

  /** A value can come in pieces, so it is looked for again in what the pieces make. */
  private emit(frames: ChatFrame[]): void {
    for (const frame of frames) this.deps.send('socket:data', hideIn(frame, this.hide));
  }

  // ---- Messages from the agent ---------------------------------------------

  private onUpdate(params: any): void {
    const session = this.sessionsById.get(params?.sessionId);
    if (!params?.update) return;
    if (!session) return void this.subagents.onUpdate(params.sessionId, params.update);
    const update = this.subagents.named(session, params.update);
    if (update.sessionUpdate === 'subagent_update') {
      // One session cannot be a chat and a subagent at once.
      if (!this.sessionsById.has(update.sessionId)) this.subagents.announce(session, session.id, update);
      return;
    }
    // It is no part of the conversation, so it counts at any time, also while a chat is opened again.
    if (update.sessionUpdate === 'notice') return this.emit(noticeFrames(session.key, this.name, update));
    session.usage = reduceUsage(session.usage, update, session.turn !== null);
    const info = reduceInfo(session.info, update);
    if (info !== session.info) {
      this.infos.set(session, info);
    } else if (isRecordUpdate(update)) {
      this.onRecord(session, update);
    } else if (session.replay) {
      session.replay.add(update);
    } else if (session.turn) {
      const { turn, frames } = translateUpdate(session.turn, update);
      session.turn = turn;
      this.emit(frames);
    } else if (!session.isMuted) {
      if (isLateWork(update)) session.late ??= this.startLateTurn(session);
      session.late?.add(update);
    }
  }

  private onRecord(session: Session, update: any): void {
    const begin = () => (session.isMuted ? null : (session.late ??= this.startLateTurn(session)).turn);
    const news = applyRecord(update, { replies: repliesOf(session), live: liveReply(session), begin, self: session.id, nameOf: (id) => this.subagents.nameOf(session, id) });
    session.late?.goOn();
    if (news && !session.replay) this.emit([recordFrame(session.key, news.reply, news.change, isOver(session, news.reply))]);
  }

  /** A subagent that works on after the turn can still change files, so that counts as work after the turn. */
  private watchSubagents(session: Session): void {
    if (session.isPreparing || session.turn || session.replay || this.findSession(session.key) !== session) return;
    if (this.subagents.isWorking(session)) session.late ??= this.startLateTurn(session);
    session.late?.goOn();
  }

  private startLateTurn(session: Session): LateTurn {
    const runId = `late-${randomUUID()}`;
    this.deps.turnRecorder?.goOn(session.key, runId);
    return new LateTurn(runId, session.key, session.lastTools, {
      emit: (frames) => this.emit(frames),
      quietMs: this.deps.lateQuietMs ?? LATE_QUIET_MS,
      isBusy: () => this.subagents.isWorking(session),
      onEnd: (turn) => {
        session.late = null;
        remember(session, 'assistant', turn.text, turn);
        void this.deps.turnRecorder?.after(runId);
      }
    });
  }

  private async onAgentRequest(method: string, params: any, signal: AbortSignal): Promise<any> {
    if (method !== 'session/request_permission') throw new RpcError(METHOD_NOT_FOUND, `DRAM does not support ${method}`);

    const session = this.sessionsById.get(params?.sessionId);
    const asker = session ? this.askerOf(session) : this.subagents.asker(params?.sessionId);
    return askPermission(asker, params, signal, this.deps);
  }

  /** Null when the chat's own agent may not ask now. */
  private askerOf(session: Session): Asker | null {
    const { key, turn, late, questions, cancelling, isMuted, lastTools } = session;
    const mayAsk = turn ? !cancelling : !isMuted && this.subagents.has(session);
    return mayAsk ? { sessionKey: key, name: this.name, tools: (turn ?? late?.turn)?.tools ?? lastTools, questions } : null;
  }
}
