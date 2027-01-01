/** What an engine tells DRAM about its turns, for the copies of the folder and for the check after a turn. */
import type { TurnRecorder } from '../checkpoints/turn-recorder.js';
import type { DoneChecks } from './done-check.js';

export interface TurnEnd {
  /** `failed` is every end that is not the agent's own, and not the user's. */
  how: 'done' | 'stopped' | 'failed';
  usedTools: boolean;
}

/** `stopReason` is the engine's own word, or empty when the turn broke off. */
export const turnEnd = (stopReason: string, tools: object = {}): TurnEnd => ({
  how: stopReason === 'end_turn' ? 'done' : stopReason === 'cancelled' ? 'stopped' : 'failed',
  usedTools: Object.keys(tools).length > 0
});

export interface TurnHooks {
  /** Comes back when the agent may start. */
  before(chatId: string, turnId: string, isStopped: () => boolean): Promise<void>;
  /** Comes back when the next turn may start. Without `end`, it was work that went on after a turn. */
  after(turnId: string, end?: TurnEnd): Promise<unknown>;
  /** The agent goes on after its turn. */
  goOn(chatId: string, turnId: string): void;
}

export function withChecks(recorder: Pick<TurnRecorder, 'before' | 'after' | 'goOn'>, checks: Pick<DoneChecks, 'before' | 'after' | 'goOn'>): TurnHooks {
  return {
    async before(chatId, turnId, isStopped) {
      await checks.before(chatId, turnId);
      await recorder.before(chatId, turnId, isStopped);
    },
    async after(turnId, end = { how: 'done', usedTools: true }) {
      const files = await recorder.after(turnId);
      // Not waited for, because the user may send the next message while the command runs.
      void checks.after(turnId, end, files);
    },
    goOn(chatId, turnId) {
      checks.goOn(chatId, turnId);
      recorder.goOn(chatId, turnId);
    }
  };
}
