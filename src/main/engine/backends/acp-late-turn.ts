/**
 * Shows what an ACP agent says or does after its turn ended, such as the result of work it left running.
 *
 * ACP v1 does not say when such work is over, so a short silence ends it, unless a subagent still works.
 * shortcut: a longer pause splits one answer into two messages. Upgrade to ACP v2, which sends a state for it.
 */
import { blockText, endLateTurn, startTurn, translateUpdate } from './acp-translate.js';
import type { ChatFrame, ToolCall, TurnState } from './acp-translate.js';

export interface LateTurnDeps {
  emit(frames: ChatFrame[]): void;
  quietMs: number;
  /** True while something is known to go on, so that a silence does not end it. */
  isBusy(): boolean;
  /** Called once, with everything that was said and done. */
  onEnd(turn: TurnState): void;
}

/** Thoughts and plans alone are not worth a message. */
export function isLateWork(update: any): boolean {
  if (update?.sessionUpdate === 'agent_message_chunk') return blockText(update.content).trim() !== '';
  return (update?.sessionUpdate === 'tool_call' || update?.sessionUpdate === 'tool_call_update') && Boolean(update.toolCallId);
}

export class LateTurn {
  /** What it is so far. */
  turn: TurnState;
  private deps: LateTurnDeps;
  private timer: NodeJS.Timeout | undefined;
  private isOver = false;

  /** `tools` are the calls of the turn before, because an update names only what changed. */
  constructor(runId: string, sessionKey: string, tools: Record<string, ToolCall>, deps: LateTurnDeps) {
    this.turn = { ...startTurn(runId, sessionKey).turn, tools };
    this.deps = deps;
  }

  add(update: any): void {
    const { turn, frames } = translateUpdate(this.turn, update);
    this.turn = turn;
    this.deps.emit(frames);
    this.goOn();
  }

  /** Something was heard, so it is not over yet. */
  goOn(): void {
    if (this.isOver) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.deps.isBusy() ? this.goOn() : this.end()), this.deps.quietMs);
    this.timer.unref();
  }

  end(): void {
    if (this.isOver) return;
    this.isOver = true;
    clearTimeout(this.timer);
    // A subagent can work on without a word here.
    if (this.turn.text || this.turn.parts.length > 0) this.deps.emit(endLateTurn(this.turn));
    this.deps.onEnd(this.turn);
  }
}
