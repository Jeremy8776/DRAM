/**
 * Works out how many tokens one turn used, from what an ACP (Agent Client Protocol, v1) agent reports.
 * Pure: no I/O, and the input is never changed.
 * https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/token-usage.mdx
 *
 * Agents report in two ways:
 * - `token_usage` updates, one for each model call. New in ACP 1.26, and only sent when DRAM asks for them.
 * - `usage` in the answer to a prompt. It left ACP in 1.26, but older agents still send it.
 *
 * Invariants:
 * - One turn is counted from one of the two, never from both. The updates win.
 * - What is not known is null, never zero.
 * - The chat's own total (`cumulativeUsage`) is not used here. It also counts work outside the turn and can
 *   start again, so ACP asks clients not to subtract one from another. `acp-session-info.ts` shows it as it is.
 */

interface Tokens {
  /** Everything the model read, including what came from or went into the provider's cache. */
  inputTokens: number;
  outputTokens: number;
}

/** Tokens and cost of one turn. `cost` is null when the agent did not report it. */
export interface TurnUsage extends Tokens {
  cost: number | null;
}

/**
 * What the `usage` in an agent's answer stands for: a running total of the chat, or this turn only. The field
 * never said which, so DRAM reads it only for agents where somebody has checked.
 */
export type UsageField = 'total' | 'turn';

/** What one chat has reported so far. */
export interface UsageLog {
  /** The sum of this turn's updates. Null when there was none, and `unclear` when one of them could not be read. */
  turn: Tokens | 'unclear' | null;
  /** The last running total from `usage`. Null when it is not known, as in a chat that was just opened again. */
  total: Tokens | null;
  /** In US dollars, for the whole chat. */
  cost: number | null;
  /** The same, when the last turn ended. Null when it is not known. */
  costBefore: number | null;
}

const NOTHING: Tokens = { inputTokens: 0, outputTokens: 0 };

/** `isNew` is false for a chat that the agent opened again: what it used before is not known. */
export function newUsage(isNew: boolean): UsageLog {
  return { turn: null, total: isNew ? NOTHING : null, cost: null, costBefore: isNew ? 0 : null };
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Reads the `Usage` of ACP 1.26, in which input and output already hold their cached and thinking parts. */
export function readTokens(usage: any): Tokens | null {
  const { totalTokens, inputTokens, outputTokens } = usage ?? {};
  if (isCount(inputTokens) && isCount(outputTokens)) return { inputTokens, outputTokens };
  if (!isCount(totalTokens)) return null;
  // ACP says that the two add up to the total, so one gives the other.
  if (isCount(inputTokens)) return { inputTokens, outputTokens: Math.max(0, totalTokens - inputTokens) };
  if (isCount(outputTokens)) return { inputTokens: Math.max(0, totalTokens - outputTokens), outputTokens };
  return null;
}

/**
 * Reads the older `usage`.
 *
 * ACP did not say whether `inputTokens` includes cached input, and agents differ. Some also leave
 * cache writes out, so the parts cannot simply be added up. `totalTokens` is the sum of every kind,
 * so whatever it holds beyond input and output is cached input, or thinking that the agent counts
 * apart from its output.
 */
export function readOldUsage(tokens: any): Tokens {
  const count = (key: string) => Math.max(0, Number(tokens?.[key]) || 0);
  const inputTokens = count('inputTokens');
  const outputTokens = count('outputTokens');
  const thoughtTokens = count('thoughtTokens');
  const cached = count('cachedReadTokens') + count('cachedWriteTokens');
  const rest = Math.max(0, count('totalTokens') - inputTokens - outputTokens);
  const thoughtIsApart = thoughtTokens > 0 && rest === thoughtTokens + cached;
  return thoughtIsApart
    ? { inputTokens: inputTokens + cached, outputTokens: outputTokens + thoughtTokens }
    : { inputTokens: inputTokens + rest, outputTokens };
}

const add = (a: Tokens, b: Tokens): Tokens => ({ inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens });
const since = (before: Tokens, after: Tokens): Tokens => ({
  inputTokens: Math.max(0, after.inputTokens - before.inputTokens), outputTokens: Math.max(0, after.outputTokens - before.outputTokens)
});

/** `isInTurn` is false for what an agent reports between turns. Such a call belongs to no turn. */
export function reduceUsage(log: UsageLog, update: any, isInTurn: boolean): UsageLog {
  if (update?.sessionUpdate === 'token_usage' && isInTurn) {
    const tokens = readTokens(update.usage);
    return { ...log, turn: tokens && log.turn !== 'unclear' ? add(log.turn ?? NOTHING, tokens) : 'unclear' };
  }
  if (update?.sessionUpdate === 'usage_update' && update.cost?.currency === 'USD' && isCount(update.cost.amount)) {
    const cost = update.cost.amount;
    return { ...log, cost, costBefore: log.costBefore ?? (isInTurn ? null : cost) };
  }
  return log;
}

export const startUsage = (log: UsageLog): UsageLog => ({ ...log, turn: null });

/** Ends a turn. `answer` is the agent's answer to the prompt, and `field` says what its `usage` means. */
export function endUsage(log: UsageLog, answer: any, field?: UsageField): { log: UsageLog; usage: TurnUsage | null } {
  const reported = field && answer?.usage ? readOldUsage(answer.usage) : null;
  const total = reported && field === 'total' ? reported : log.total;
  const fromAnswer = reported && field === 'total' ? log.total && since(log.total, reported) : reported;
  const tokens = log.turn && log.turn !== 'unclear' ? log.turn : fromAnswer;
  const cost = log.cost === null || log.costBefore === null ? null : Math.max(0, log.cost - log.costBefore);
  return { log: { ...log, turn: null, total, costBefore: log.cost ?? log.costBefore }, usage: tokens && { ...tokens, cost } };
}
