/**
 * Runs a team: it hands out the tasks of a plan, each to an agent in its own separate copy, and puts the work together
 * in the team's copy. That one is the folder of the lead's chat.
 *
 * Invariants:
 * - No task starts before the user approved the plan, and none after a pause.
 * - The user's project is never touched here. Only "Bring back" in the lead's chat does that.
 * - The team's copy changes only while the lead is quiet, and by one task at a time.
 * - A task counts as done only when its agent says so or changed something, its check did not fail, and every change of
 *   it fits. Anything else waits for the user, and the tasks that do not need it go on.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { lastWords, problemOf, readPlan, readReport } from '../../shared/team-plan.js';
import type { CheckPhase } from '../../shared/types/checks.js';
import { MAX_AT_ONCE, MAX_GOAL, MAX_TASK_TITLE } from '../../shared/types/teams.js';
import type { PlannedTask, StartedTeam, Team, TeamMessage, TeamRequest, TeamTask } from '../../shared/types/teams.js';
import type { ChatIndex } from '../chats/chat-index.js';
import type { DoneChecks } from '../checks/done-check.js';
import type { TurnEnd, TurnHooks } from '../checks/turn-hooks.js';
import { capabilitiesOf } from '../engine/backends/backend-registry.js';
import type { BackendRegistry, GatewayEngine } from '../engine/backends/backend-registry.js';
import { KeyedQueue } from '../keyed-queue.js';
import type { Worktrees } from '../worktrees/worktrees.js';
import type { TeamFile } from './team-file.js';
import { changedByTwo, planText, reviewText, taskText } from './team-words.js';

const GONE = 'DRAM does not have this team any more.';
const NO_PLAN = 'The lead wrote no plan that DRAM can read. Ask for it again in the chat, or write the tasks yourself.';
const SILENT = 'The agent changed no file, and did not say that it is done. Read its reply. Then answer it, or count the task as done.';
const MAX_TITLE = 200;
/** An agent can talk for a long time, and only the end counts. */
const MAX_HEARD = 200_000;

export interface TeamDeps {
  index: Pick<ChatIndex, 'get' | 'add'>;
  registry: Pick<BackendRegistry, 'getEngine' | 'hasEngine' | 'startEngine'>;
  worktrees: Pick<Worktrees, 'make' | 'look' | 'bringBack' | 'isBusy'>;
  checks: Pick<DoneChecks, 'list' | 'set'>;
  getDefaultFolder(): Promise<string>;
  file: TeamFile;
  send(message: TeamMessage): void;
  tell(team: Team | { id: string; isGone: true }): void;
  debugLog(...args: any[]): void;
  now?(): number;
}

/** What a chat of a team said in its last turn, and how that ended. */
interface Heard {
  text: string;
  how: TurnEnd['how'];
}

const newTask = (task: PlannedTask): TeamTask => ({ ...task, state: 'waiting', chatId: null, tries: [], why: '', isClash: false, summary: '', files: 0, startedAt: null, endedAt: null, tokens: null });

export class Teams {
  private deps: TeamDeps;
  private teams: Map<string, Team>;
  private queue = new KeyedQueue();
  /** The chats of turns that run now. */
  private turns = new Map<string, string>();
  private heard = new Map<string, string>();
  private ends = new Map<string, Heard>();

  constructor(deps: TeamDeps) {
    this.deps = deps;
    this.teams = new Map(deps.file.load().filter(({ id }) => deps.index.get(id)).map((team) => [team.id, team]));
  }

  // ---- What the user does ------------------------------------------------------

  list(): Team[] {
    return [...this.teams.values()];
  }

  /** Makes the team's copy and the chat of the lead. Nothing is left behind when it fails. */
  async start({ chatId, folder: wanted, goal, leadId, workers, limit, hasReview, isPlanned }: TeamRequest): Promise<StartedTeam> {
    const { index, registry, worktrees, checks } = this.deps;
    const chat = index.get(chatId);
    if (!chat) throw new Error('DRAM does not have this chat.');
    const words = goal.trim();
    if (!words) throw new Error('Say what the team should do.');
    if (words.length > MAX_GOAL) throw new Error('This goal is too long.');
    if (workers.length === 0) throw new Error('Choose at least one agent for the work.');
    const engines = [leadId, ...workers].map((id) => registry.getEngine(id));
    for (const engine of engines) if (!capabilitiesOf(engine).usesFolder) throw new Error(`DRAM cannot give ${engine.name} a folder to work in, so it cannot be in a team.`);
    // The work of a team goes back to the project, so it must not begin in somebody else's copy.
    const folder = wanted ?? chat.worktree?.folder ?? chat.folder ?? await this.deps.getDefaultFolder();
    if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) throw new Error('The folder of the project does not exist any more.');
    await this.startEngine(engines[0]);

    const copy = await worktrees.make(folder);
    const id = `chat-${randomUUID()}`;
    const title = words.split('\n')[0].replace(/\s+/g, ' ');
    index.add({ id, title: `Team: ${title}`.slice(0, MAX_TITLE), engineId: leadId, folder: copy.folder, worktree: { id: copy.id, folder } });
    const check = checks.list().find((each) => each.chatId === chatId)?.check;
    const problem = check?.isOn ? await checks.set(id, check).then(() => null, (err) => `The check is not on in this team. ${err.message}`) : null;
    const team: Team = { id, goal: words, workers: [...new Set(workers)], limit: Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_AT_ONCE), hasReview, phase: isPlanned ? 'planning' : 'draft', tasks: [], isBrought: false, problem: '' };
    this.teams.set(id, team);
    this.changed(team);
    if (isPlanned) this.say(id, planText(words, this.agentsOf(team).map(({ name }) => name), team.limit), words);
    return { id, problem };
  }

  /** The user approved this plan. */
  async run(id: string, tasks: PlannedTask[]): Promise<void> {
    const team = this.find(id);
    if (team.phase !== 'draft') throw new Error('This team has started already.');
    const problem = problemOf(tasks, team.workers);
    if (problem) throw new Error(problem);
    team.tasks = tasks.map(({ id: taskId, title, details, engineId, after }) => newTask({ id: taskId, title: title.trim().slice(0, MAX_TASK_TITLE), details, engineId, after }));
    this.setPhase(team, 'running');
    this.pump(id);
  }

  /** Nothing new starts. What an agent does now goes on. */
  pause(id: string): void {
    const team = this.find(id);
    if (team.phase === 'running') this.setPhase(team, 'paused');
  }

  goOn(id: string): void {
    const team = this.find(id);
    if (team.phase !== 'paused') return;
    this.setPhase(team, 'running');
    this.pump(id);
  }

  /** From the newest work of the team, in a new chat. The old chat stays as it is. */
  tryAgain(id: string, taskId: string, engineId: string): void {
    const { team, task } = this.findStuck(id, taskId);
    if (!team.workers.includes(engineId)) throw new Error('This agent is not in the team.');
    const tries = [...task.tries, ...(task.chatId ? [task.chatId] : [])];
    Object.assign(task, newTask({ ...task, engineId }), { tries });
    this.goOnOrShow(team);
  }

  /** The user read the reply, and takes what is there. */
  accept(id: string, taskId: string): void {
    const { team, task } = this.findStuck(id, taskId);
    Object.assign(task, { why: '', isClash: false, state: task.chatId ? 'joining' : 'done', endedAt: task.endedAt ?? this.now() });
    this.goOnOrShow(team);
  }

  /** The chat of the lead, or of a worker, was deleted. */
  forgetChat(chatId: string): void {
    if (this.teams.delete(chatId)) {
      this.deps.file.save(this.list());
      this.deps.tell({ id: chatId, isGone: true });
      return;
    }
    for (const team of this.teams.values()) {
      const past = team.tasks.find(({ tries }) => tries.includes(chatId));
      if (!past) continue;
      past.tries = past.tries.filter((id) => id !== chatId);
      return this.changed(team);
    }
    const { team, task } = this.taskOf(chatId) ?? {};
    if (!team || !task) return;
    task.chatId = null;
    if (task.state === 'done') this.changed(team);
    else this.stick(team, task, 'Its chat was deleted.');
  }

  /** Everything in this copy is in the project now. */
  noteBrought(copyId: string): void {
    const team = this.list().find(({ id, phase }) => phase === 'done' && this.deps.index.get(id)?.worktree?.id === copyId);
    if (!team || team.isBrought) return;
    team.isBrought = true;
    this.changed(team);
  }

  // ---- What the agents do --------------------------------------------------------

  /** Goes around what the turns already do, so that a turn is over here only when it is over there. */
  watch(hooks: TurnHooks): TurnHooks {
    return {
      before: (chatId, turnId, isStopped) => {
        this.noteStart(chatId, turnId);
        return hooks.before(chatId, turnId, isStopped);
      },
      goOn: (chatId, turnId) => {
        this.noteStart(chatId, turnId, true);
        hooks.goOn(chatId, turnId);
      },
      after: async (turnId, end) => {
        try {
          return await hooks.after(turnId, end);
        } finally {
          const chatId = this.turns.get(turnId);
          this.turns.delete(turnId);
          if (chatId) this.noteEnd(chatId, end?.how ?? 'done');
        }
      }
    };
  }

  /** Every frame that goes to the page. Only the last reply of a team's chat is kept. */
  hear(frame: any): void {
    const { state, sessionKey, message, usage } = (frame?.event === 'chat' && frame.payload) || {};
    if (state !== 'final' || !this.isMember(sessionKey)) return;
    const text = String(message?.content?.[0]?.text ?? '');
    if (text) this.heard.set(sessionKey, text.slice(-MAX_HEARD));
    const { team, task } = this.taskOf(sessionKey) ?? {};
    const used = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
    if (team && task && used > 0) {
      task.tokens = (task.tokens ?? 0) + used;
      this.changed(team);
    }
  }

  /** The check of a chat has news. */
  noteCheck(chatId: string, phase: CheckPhase | undefined, why = ''): void {
    const { team, task } = this.taskOf(chatId) ?? {};
    const end = this.ends.get(chatId);
    if (!team || !task || !end || this.isAtWork(chatId) || (task.state !== 'working' && task.state !== 'stuck')) return;
    // Without a phase, the user took the check away.
    if (phase === 'passed' || (!phase && task.state === 'working')) this.settle(team, task, end);
    else if (phase === 'failed' || phase === 'refused') this.stick(team, task, `The check did not pass. ${why}`.trim());
  }

  /** `isLate` is work that goes on after a turn. What the agent said in that turn still counts. */
  private noteStart(chatId: string, turnId: string, isLate = false): void {
    if (!this.isMember(chatId)) return;
    this.turns.set(turnId, chatId);
    this.ends.delete(chatId);
    if (!isLate) this.heard.delete(chatId);
    const own = this.teams.get(chatId);
    // The lead can change more now.
    if (own?.isBrought) {
      own.isBrought = false;
      this.changed(own);
    }
    const { team, task } = this.taskOf(chatId) ?? {};
    if (!team || !task || task.state === 'working') return;
    // The user wrote in the chat of this task.
    Object.assign(task, { state: 'working', why: '', isClash: false, endedAt: null });
    this.changed(team);
  }

  private noteEnd(chatId: string, how: TurnEnd['how']): void {
    if (this.isAtWork(chatId)) return;
    const end = { text: this.heard.get(chatId) ?? '', how };
    const lead = this.teams.get(chatId);
    if (lead) return this.noteLead(lead, end);
    const { team, task } = this.taskOf(chatId) ?? {};
    if (!team || !task || task.state === 'done') return;
    this.ends.set(chatId, end);
    if (how === 'stopped') return this.stick(team, task, 'It was stopped.');
    if (how === 'failed') return this.stick(team, task, 'The agent could not finish its turn. Its chat says why.');
    const phase = this.deps.checks.list().find((each) => each.chatId === chatId)?.result?.phase;
    // The check says by itself how it ends.
    if (phase === 'waiting' || phase === 'running' || phase === 'sent') return;
    this.settle(team, task, end);
  }

  private noteLead(team: Team, { text, how }: Heard): void {
    if (team.phase === 'planning' || team.phase === 'draft') {
      const plan = readPlan(text, this.agentsOf(team));
      if (plan && 'tasks' in plan) Object.assign(team, { tasks: plan.tasks.map(newTask), problem: '' });
      else if (plan && 'problem' in plan) team.problem = `${plan.problem} Ask the lead to mend it, or write the tasks yourself.`;
      else if (team.phase === 'planning') team.problem = how === 'done' ? NO_PLAN : 'The lead did not finish the plan. Ask for it again in the chat, or write the tasks yourself.';
      this.setPhase(team, 'draft');
      return;
    }
    if (team.phase === 'reviewing') this.setPhase(team, 'done');
    this.pump(team.id);
  }

  /** The turn is over, and no check is against it. */
  private settle(team: Team, task: TeamTask, { text }: Heard): void {
    const report = readReport(text);
    if (report && !report.isDone) return this.stick(team, task, report.summary || 'The agent needs you. Read its reply.');
    Object.assign(task, { state: 'joining', summary: report?.summary || lastWords(text), endedAt: this.now() });
    this.changed(team);
    this.pump(team.id, report ? undefined : task.id);
  }

  // ---- The work --------------------------------------------------------------------

  /** `silent` is a task whose agent gave no report. */
  private pump(id: string, silent?: string): void {
    void this.queue.run(id, async () => {
      const team = this.teams.get(id);
      if (!team) return;
      // The lead's next turn end calls this again.
      for (const task of team.tasks.filter(({ state }) => state === 'joining')) if (!this.isAtWork(id)) await this.join(team, task, task.id === silent);
      while (team.phase === 'running' && !this.isAtWork(id)) {
        const next = this.nextOf(team);
        if (!next) break;
        await this.begin(team, next);
      }
      if (team.phase === 'running' && team.tasks.every(({ state }) => state === 'done')) this.finish(team);
    }).catch((err) => this.deps.debugLog('[Teams] Could not go on:', err.message));
  }

  private nextOf(team: Team): TeamTask | undefined {
    if (team.tasks.filter(({ state }) => state === 'working').length >= team.limit) return undefined;
    const done = new Set(team.tasks.filter(({ state }) => state === 'done').map(({ id }) => id));
    return team.tasks.find(({ state, after }) => state === 'waiting' && after.every((id) => done.has(id)));
  }

  private async begin(team: Team, task: TeamTask): Promise<void> {
    const { index, registry, worktrees, checks } = this.deps;
    Object.assign(task, { state: 'working', startedAt: this.now() });
    this.changed(team);
    try {
      const lead = index.get(team.id);
      if (!lead?.folder) throw new Error(GONE);
      await this.startEngine(registry.getEngine(task.engineId));
      const copy = await worktrees.make(lead.folder);
      const chatId = `chat-${randomUUID()}`;
      index.add({ id: chatId, title: task.title, engineId: task.engineId, folder: copy.folder, worktree: { id: copy.id, folder: lead.folder } });
      task.chatId = chatId;
      const check = checks.list().find((each) => each.chatId === team.id)?.check;
      if (check?.isOn) await checks.set(chatId, check);
      this.changed(team);
      this.say(chatId, taskText(team, task), [task.title, task.details].filter(Boolean).join('\n\n'));
    } catch (err) {
      this.stick(team, task, `It could not start. ${err.message}`);
    }
  }

  /** Puts the changes of a task in the team's copy. All of them, or none. */
  private async join(team: Team, task: TeamTask, isSilent: boolean): Promise<void> {
    const copyId = task.chatId && this.deps.index.get(task.chatId)?.worktree?.id;
    try {
      if (!copyId) throw new Error('Its separate copy is gone.');
      // An agent can go on after its turn. Its next end comes here again.
      if (this.deps.worktrees.isBusy(copyId)) return;
      const { files, seen } = await this.deps.worktrees.look(copyId);
      const isNew = files.some(({ state }) => state !== 'as-left');
      if (!isNew && isSilent && task.files === 0) return this.stick(team, task, SILENT);
      const clash = files.filter(({ state }) => state === 'later' || state === 'blocked').map(({ path }) => path);
      if (clash.length > 0) return this.stick(team, task, changedByTwo(clash), true);
      if (isNew) {
        const { left } = await this.deps.worktrees.bringBack(copyId, seen);
        if (left.length > 0) return this.stick(team, task, changedByTwo(left.map(({ path }) => path)), true);
      }
      Object.assign(task, { state: 'done', why: '', files: task.files + files.length });
      this.changed(team);
    } catch (err) {
      this.stick(team, task, `Its changes could not go to the others. ${err.message}`);
    }
  }

  private finish(team: Team): void {
    // One task alone has nothing that must fit together.
    if (!team.hasReview || team.tasks.length < 2) return this.setPhase(team, 'done');
    this.setPhase(team, 'reviewing');
    this.say(team.id, reviewText(team), 'All tasks are done. Check the whole, and mend what does not fit together.');
  }

  // ---- Helpers ------------------------------------------------------------------------

  private async startEngine(engine: GatewayEngine): Promise<void> {
    await this.deps.registry.startEngine(engine);
    if (!engine.isConnected()) throw new Error(engine.getNotReadyReason?.() || `${engine.name} is not ready.`);
  }

  private say(chatId: string, text: string, asked: string): void {
    this.deps.send({ chatId, runId: `team-${randomUUID()}`, text, asked });
  }

  private stick(team: Team, task: TeamTask, why: string, isClash = false): void {
    Object.assign(task, { state: 'stuck', why, isClash, endedAt: this.now() });
    this.changed(team);
    // Another task can have the free place.
    this.pump(team.id);
  }

  private goOnOrShow(team: Team): void {
    if (team.phase === 'done' || team.phase === 'reviewing') Object.assign(team, { phase: 'running', isBrought: false });
    this.changed(team);
    this.pump(team.id);
  }

  private setPhase(team: Team, phase: Team['phase']): void {
    team.phase = phase;
    team.isBrought = false;
    if (phase !== 'draft') team.problem = '';
    this.changed(team);
  }

  private changed(team: Team): void {
    this.deps.file.save(this.list());
    this.deps.tell(structuredClone(team));
  }

  private agentsOf(team: Team): { id: string; name: string }[] {
    return team.workers.filter((id) => this.deps.registry.hasEngine(id)).map((id) => ({ id, name: this.deps.registry.getEngine(id).name }));
  }

  private find(id: string): Team {
    const team = this.teams.get(id);
    if (!team) throw new Error(GONE);
    return team;
  }

  private findStuck(id: string, taskId: string): { team: Team; task: TeamTask } {
    const team = this.find(id);
    const task = team.tasks.find((each) => each.id === taskId);
    if (task?.state !== 'stuck') throw new Error('This task does not wait for you any more.');
    return { team, task };
  }

  private taskOf(chatId: string): { team: Team; task: TeamTask } | null {
    for (const team of this.teams.values()) {
      const task = team.tasks.find((each) => each.chatId === chatId);
      if (task) return { team, task };
    }
    return null;
  }

  private isMember(chatId: string): boolean {
    return this.teams.has(chatId) || this.taskOf(chatId) !== null;
  }

  private isAtWork(chatId: string): boolean {
    return [...this.turns.values()].includes(chatId);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
