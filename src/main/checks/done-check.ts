/**
 * The "Done when" check: after a turn, DRAM runs the user's own command in the chat's folder. A failure goes back to
 * the agent as a normal message, until the command passes or the tries run out.
 *
 * Invariants:
 * - The command comes only from the user's own typing (`set`). It is never read from a reply or a project file.
 * - DRAM sends at most `retries` messages by itself after each message of the user, and never on a timer.
 * - It sends nothing more after a stop, a question to the user, a turn that changed nothing, or a change to a file
 *   that must not change.
 * - A new message of the user ends whatever the last one started.
 * - How a check ended is still known after a restart, and DRAM does nothing with it by itself.
 */
import { randomUUID } from 'crypto';
import type { ChatCheck, CheckMessage, CheckResult, DoneCheck } from '../../shared/types/checks.js';
import type { ResultStore } from './check-results.js';
import { failureText, howItFailed } from './check-words.js';
import { changedFiles, missingFiles } from './protected-files.js';
import type { Prints } from './protected-files.js';
import type { CommandEnd, RunOptions } from './run-command.js';
import type { TurnEnd } from './turn-hooks.js';

const ASKED = 'The agent asked you something on the way, so DRAM sent nothing more.';
const NO_CHANGE = 'The agent changed no file, so DRAM sent nothing more.';
const NOT_DONE = 'The agent did not finish its turn.';
const BUSY = 'The agent works in this chat now. Wait until it is done, or stop it first.';
const MAX_NAMED = 5;

export interface CheckDeps {
  saved: { get(): Record<string, DoneCheck>; set(all: Record<string, DoneCheck>): Promise<unknown> };
  results: ResultStore;
  getFolder(chatId: string): Promise<string>;
  run(command: string, folder: string, signal: AbortSignal, options: RunOptions): Promise<CommandEnd>;
  readPrints(folder: string, names: string[]): Promise<Prints>;
  /** Sends a message in the chat, under this run id. */
  send(message: CheckMessage): void;
  tell(news: ChatCheck): void;
  debugLog(...args: any[]): void;
}

/** Everything that follows from one message of the user. */
interface Task {
  /** Messages that DRAM sent. */
  sent: number;
  /** The last run of the command, counted from 1. */
  run: number;
  result: CheckResult | null;
  /** The last failure. */
  end: CommandEnd | null;
  /** The files that must not change, as they were before the agent started. Null when DRAM could not read them. */
  prints: Prints | null;
  wasAsked: boolean;
  /** Set while the command runs. */
  stop: AbortController | null;
  /** It is from before DRAM was started. */
  isOld: boolean;
}

interface Turn {
  chatId: string;
  task: Task;
  kind: 'user' | 'retry' | 'late';
  isRunning: boolean;
}

const newTask = (): Task => ({ sent: 0, run: 0, result: null, end: null, prints: null, wasAsked: false, stop: null, isOld: false });

export class DoneChecks {
  private deps: CheckDeps;
  /** The last task of each chat. One that is not here any more is over, and whatever still comes from it is ignored. */
  private tasks = new Map<string, Task>();
  private turns = new Map<string, Turn>();

  constructor(deps: CheckDeps) {
    this.deps = deps;
    for (const [chatId, kept] of deps.results.load()) this.tasks.set(chatId, { ...newTask(), ...kept, run: kept.result.run, isOld: true });
  }

  // ---- What the user does --------------------------------------------------

  list(): ChatCheck[] {
    const saved = this.deps.saved.get();
    return [...new Set([...Object.keys(saved), ...this.tasks.keys()])]
      .map((chatId) => ({ chatId, check: saved[chatId] ?? null, result: this.tasks.get(chatId)?.result ?? null }));
  }

  /** Counts from the turn that runs now, if there is one. */
  async set(chatId: string, check: DoneCheck): Promise<void> {
    const prints = check.isOn && check.protect.length > 0 ? await this.deps.readPrints(await this.deps.getFolder(chatId), check.protect) : null;
    const missing = prints ? missingFiles(prints) : [];
    if (missing.length > 0) throw new Error(`This is not in the chat's folder: ${missing.join(', ')}`);
    await this.deps.saved.set({ ...this.deps.saved.get(), [chatId]: check });
    const turn = [...this.turns.values()].find((each) => each.chatId === chatId && each.isRunning && each.kind === 'user');
    if (!check.isOn || !turn || turn.task !== this.tasks.get(chatId)) {
      this.stop(chatId);
      return;
    }
    turn.task.prints = prints ?? new Map();
    this.show(chatId, turn.task, check, 'waiting');
  }

  /** Runs the command now, and accepts all files as they are. Sends nothing by itself. */
  async runNow(chatId: string): Promise<void> {
    const check = this.activeCheck(chatId);
    if (!check) throw new Error('This chat has no check.');
    if (this.isBusy(chatId)) throw new Error(BUSY);
    this.stop(chatId);
    const task = newTask();
    this.tasks.set(chatId, task);
    task.prints = await this.look(chatId, check);
    void this.check(chatId, task, check, { mayGoOn: false });
  }

  /** The user sends the last failure, and the tries start again. */
  sendNow(chatId: string): void {
    const check = this.activeCheck(chatId);
    const task = this.tasks.get(chatId);
    if (!check || !task?.result?.canSend || !task.end) throw new Error('There is no failure to send any more.');
    if (this.isBusy(chatId)) throw new Error(BUSY);
    Object.assign(task, { sent: 0, run: 1, isOld: false });
    this.sendBack(chatId, task, check, task.end);
  }

  /** Ends the task of this chat, and takes its result off the screen. It does not stop the agent's own turn. */
  stop(chatId: string): void {
    const task = this.tasks.get(chatId);
    this.tasks.delete(chatId);
    task?.stop?.abort();
    this.deps.results.keep(chatId, null);
    this.deps.tell({ chatId, check: this.deps.saved.get()[chatId] ?? null, result: null });
  }

  /** The chat was deleted. */
  async forget(chatId: string): Promise<void> {
    const { [chatId]: gone, ...others } = this.deps.saved.get();
    if (gone) await this.deps.saved.set(others);
    this.stop(chatId);
  }

  /** DRAM closes. What is kept of each check then says that it was cut off. */
  stopAll(): void {
    for (const task of this.tasks.values()) task.stop?.abort();
    this.tasks.clear();
  }

  // ---- What the agent does -------------------------------------------------

  /** Comes back when the agent may start. Never rejects. */
  async before(chatId: string, turnId: string): Promise<void> {
    const retry = this.turns.get(turnId);
    if (retry) {
      retry.isRunning = true;
      return;
    }
    if (this.tasks.has(chatId)) this.stop(chatId);
    const task = newTask();
    this.tasks.set(chatId, task);
    this.turns.set(turnId, { chatId, task, kind: 'user', isRunning: true });
    const check = this.activeCheck(chatId);
    if (!check) return;
    this.show(chatId, task, check, 'waiting');
    task.prints = await this.look(chatId, check);
  }

  /** The agent goes on after its turn. */
  goOn(chatId: string, turnId: string): void {
    const task = this.tasks.get(chatId);
    if (task && !task.isOld) this.turns.set(turnId, { chatId, task, kind: 'late', isRunning: true });
  }

  /** An agent asks the user for permission. */
  noteQuestion(chatId: string): void {
    const task = this.tasks.get(chatId);
    if (task) task.wasAsked = true;
  }

  /** `files` is how many files the turn changed, or null when DRAM does not know. Never rejects. */
  async after(turnId: string, { how, usedTools }: TurnEnd, files: number | null): Promise<void> {
    const turn = this.turns.get(turnId);
    this.turns.delete(turnId);
    if (!turn || this.tasks.get(turn.chatId) !== turn.task) return;
    const { chatId, task, kind } = turn;
    const check = this.activeCheck(chatId);
    const hasChanged = files === null ? usedTools : files > 0;
    if (kind === 'retry' && check) {
      if (how === 'stopped') return this.stop(chatId);
      if (how === 'failed') return this.show(chatId, task, check, 'failed', { why: NOT_DONE, canSend: true });
      // What it did may not show in the files, such as installing a package. So the command runs once more.
      const why = task.wasAsked ? ASKED : hasChanged ? '' : NO_CHANGE;
      return this.check(chatId, task, check, { mayGoOn: !why, why });
    }
    if (kind === 'late') {
      if (check && hasChanged && task.result?.phase !== 'sent') await this.check(chatId, task, check, { mayGoOn: !task.wasAsked || task.sent === 0 });
      return;
    }
    if (check && how === 'done' && hasChanged) return this.check(chatId, task, check, { mayGoOn: true });
    if (how !== 'done') return this.stop(chatId);
    // The agent may still go on by itself, so the task stays.
    task.result = null;
    this.deps.results.keep(chatId, null);
    this.deps.tell({ chatId, check: this.deps.saved.get()[chatId] ?? null, result: null });
  }

  // ---- The check -----------------------------------------------------------

  private async check(chatId: string, task: Task, check: DoneCheck, { mayGoOn, why = '' }: { mayGoOn: boolean; why?: string }): Promise<void> {
    task.stop?.abort();
    const stop = new AbortController();
    task.stop = stop;
    const isOver = () => stop.signal.aborted || this.tasks.get(chatId) !== task;
    const isCounted = mayGoOn || task.sent > 0;
    try {
      const folder = await this.deps.getFolder(chatId);
      const problem = check.protect.length > 0 ? await this.findChange(folder, check, task) : '';
      if (isOver()) return;
      if (problem) return this.show(chatId, task, check, 'refused', { why: problem, isCounted });
      Object.assign(task, { run: task.sent + 1, end: null });
      this.show(chatId, task, check, 'running', { isCounted });
      const end = await this.deps.run(check.command, folder, stop.signal, {
        limitMs: check.minutes * 60_000,
        onOutput: (output) => {
          if (isOver() || task.result?.phase !== 'running') return;
          task.result = { ...task.result, output };
          this.deps.tell({ chatId, check, result: task.result });
        }
      });
      // The command itself may write some of them, such as snapshots.
      const prints = await this.look(chatId, check);
      if (isOver()) return;
      Object.assign(task, { prints, end });
      if (end.code === 0) return this.show(chatId, task, check, 'passed', { isCounted });
      if (mayGoOn && task.sent < check.retries) return this.sendBack(chatId, task, check, end);
      this.show(chatId, task, check, 'failed', { why: [howItFailed(end, check.minutes), why].filter(Boolean).join(' '), canSend: true, isCounted });
    } catch (err) {
      this.deps.debugLog('[Checks] Could not run a check:', err.message);
      if (!isOver()) this.show(chatId, task, check, 'failed', { why: `DRAM could not run it: ${err.message}` });
    } finally {
      if (task.stop === stop) task.stop = null;
    }
  }

  private sendBack(chatId: string, task: Task, check: DoneCheck, end: CommandEnd): void {
    task.sent++;
    task.wasAsked = false;
    const runId = `check-${randomUUID()}`;
    this.turns.set(runId, { chatId, task, kind: 'retry', isRunning: false });
    this.show(chatId, task, check, 'sent', { why: howItFailed(end, check.minutes), isCounted: true });
    this.deps.send({ chatId, runId, text: failureText(check, end) });
  }

  /** Empty when the files that must not change are as they were. */
  private async findChange(folder: string, { protect }: DoneCheck, { prints }: Task): Promise<string> {
    if (!prints) return 'DRAM could not read the files that must not change.';
    const changed = changedFiles(prints, await this.deps.readPrints(folder, protect));
    if (changed.length === 0) return '';
    const more = changed.length > MAX_NAMED ? ` and ${changed.length - MAX_NAMED} more` : '';
    return `This changed, and must not: ${changed.slice(0, MAX_NAMED).join(', ')}${more}.`;
  }

  /** Null when they cannot be read. */
  private async look(chatId: string, { protect }: DoneCheck): Promise<Prints | null> {
    if (protect.length === 0) return new Map();
    try {
      return await this.deps.readPrints(await this.deps.getFolder(chatId), protect);
    } catch (err) {
      this.deps.debugLog('[Checks] Could not read the files that must not change:', err.message);
      return null;
    }
  }

  private show(chatId: string, task: Task, check: DoneCheck, phase: CheckResult['phase'], { why = '', canSend = false, isCounted = true } = {}): void {
    const runs = Math.max(isCounted ? check.retries + 1 : 1, task.run);
    const output = ['sent', 'passed', 'failed'].includes(phase) ? task.end?.output ?? '' : '';
    task.result = { phase, command: check.command, run: task.run, runs, output, why, canSend };
    this.deps.results.keep(chatId, phase === 'waiting' ? null : { result: task.result, end: task.end, prints: task.prints });
    this.deps.tell({ chatId, check, result: task.result });
  }

  private activeCheck(chatId: string): DoneCheck | null {
    const check = this.deps.saved.get()[chatId];
    return check?.isOn ? check : null;
  }

  private isBusy(chatId: string): boolean {
    return [...this.turns.values()].some((turn) => turn.chatId === chatId && turn.isRunning);
  }
}
