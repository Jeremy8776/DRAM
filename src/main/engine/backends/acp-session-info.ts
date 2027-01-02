/**
 * Keeps what an ACP (Agent Client Protocol, v1) agent says about one session: title, commands, options,
 * modes and context size. Pure: no I/O, and the input is never changed.
 * https://agentclientprotocol.com/protocol/v1/session-config-options
 *
 * Invariants:
 * - These updates are about the session, not about a turn, so they count at any time.
 * - An update that is unknown or broken returns the same object, so a newer agent cannot break the chat.
 * - `configOptions` win over the older `modes`, as ACP asks. An agent that sends both keeps them equal.
 */
import { actsUnasked, kindOf } from '../../../shared/session-options.js';
import type { SessionChoice, SessionCommand, SessionInfo, SessionOption } from '../../../shared/types/session-info.js';

const MAX_TEXT = 200;
const MAX_DESCRIPTION = 1000;
const MODE_OPTION_ID = 'mode';

export interface AskedOption {
  optionId: string;
  value: string | boolean;
}

export interface AgentInfo {
  title: string | null;
  commands: SessionCommand[];
  context: SessionInfo['context'];
  /** The agent's own count for the whole chat. */
  totalTokens: number | null;
  /** From `configOptions`. */
  options: SessionOption[];
  /** From `modes`, written as an option. */
  modes: SessionOption | null;
  /** From `models`, an older field that was never in the stable protocol but that agents still send. */
  model: SessionInfo['model'];
}

export const NO_INFO: AgentInfo = { title: null, commands: [], context: null, totalTokens: null, options: [], modes: null, model: null };

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

/** One line of text, or an empty string. */
function line(value: unknown, max = MAX_TEXT): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const readChoice = (choice: any, group = ''): SessionChoice => ({
  value: choice.value, name: line(choice.name) || choice.value, description: line(choice.description, MAX_DESCRIPTION), group
});

/** Choices come as one list, or in groups that each have a list. */
function readChoices(options: unknown): SessionChoice[] {
  return list(options)
    .flatMap((each) => (Array.isArray(each?.options) ? each.options.map((choice: any) => [choice, line(each.name)]) : [[each, '']]))
    .filter(([choice]) => typeof choice?.value === 'string')
    .map(([choice, group]) => readChoice(choice, group));
}

/** An option of a type that DRAM does not know is left out. The agent goes on with its current value. */
function readOption(option: any): SessionOption[] {
  const isSwitch = option?.type === 'boolean';
  const isValid = typeof option?.id === 'string' && typeof option.currentValue === (isSwitch ? 'boolean' : 'string');
  if (!isValid || (!isSwitch && option.type !== 'select')) return [];
  return [{
    id: option.id, name: line(option.name) || option.id, description: line(option.description, MAX_DESCRIPTION),
    category: typeof option.category === 'string' ? option.category : null,
    value: option.currentValue, choices: isSwitch ? [] : readChoices(option.options)
  }];
}

function readModes(modes: any): SessionOption | null {
  if (typeof modes?.currentModeId !== 'string') return null;
  const choices = list(modes.availableModes).filter((mode) => typeof mode?.id === 'string')
    .map((mode) => readChoice({ value: mode.id, name: mode.name, description: mode.description }));
  return { id: MODE_OPTION_ID, name: 'Mode', description: '', category: 'mode', value: modes.currentModeId, choices };
}

function readModel(models: any): AgentInfo['model'] {
  const id = models?.currentModelId;
  if (typeof id !== 'string' || !id) return null;
  return { id, name: line(list(models.availableModels).find((model) => model?.modelId === id)?.name) || id };
}

function readCommand(command: any): SessionCommand[] {
  const name = line(command?.name);
  return name ? [{ name, description: line(command.description, MAX_DESCRIPTION), hint: line(command.input?.hint) }] : [];
}

/** Adds what the agent answers when a session is made or reopened. */
export function readSetup(info: AgentInfo, result: any): AgentInfo {
  return {
    ...info,
    options: Array.isArray(result?.configOptions) ? result.configOptions.flatMap(readOption) : info.options,
    modes: readModes(result?.modes) ?? info.modes,
    model: readModel(result?.models) ?? info.model
  };
}

export function reduceInfo(info: AgentInfo, update: any): AgentInfo {
  switch (update?.sessionUpdate) {
    case 'available_commands_update':
      return Array.isArray(update.availableCommands) ? { ...info, commands: update.availableCommands.flatMap(readCommand) } : info;
    case 'config_option_update':
      return readSetup(info, { configOptions: update.configOptions });
    case 'current_mode_update': {
      const modes = readModes(update);
      return modes ? { ...info, modes: { ...modes, choices: info.modes?.choices ?? [] } } : info;
    }
    case 'session_info_update':
      // A field that is left out did not change. Null clears it.
      return update.title === undefined ? info : { ...info, title: line(update.title) || null };
    case 'usage_update': {
      const { used, size, cumulativeUsage } = update;
      const context = Number.isFinite(used) && Number.isFinite(size) && used >= 0 && size > 0 ? { used, size } : info.context;
      const isSame = context?.used === info.context?.used && context?.size === info.context?.size;
      // Left out means that it did not change, and null that the agent no longer counts.
      const count = cumulativeUsage === undefined ? info.totalTokens : cumulativeUsage?.totalTokens;
      const totalTokens = Number.isFinite(count) && count >= 0 ? count : null;
      return isSame && totalTokens === info.totalTokens ? info : { ...info, context, totalTokens };
    }
    default:
      return info;
  }
}

export const shownOptions = ({ options, modes }: AgentInfo) => (options.length > 0 || !modes ? options : [modes]);

/** ACP says that the category is only a hint, so the usual id counts too. */
const findOption = (options: SessionOption[], kind: string) => options.find(({ category }) => category === kind) ?? options.find(({ id }) => id === kind);

function valueOf(option: SessionOption | undefined): { id: string; name: string } | null {
  if (typeof option?.value !== 'string' || !option.value) return null;
  return { id: option.value, name: option.choices.find(({ value }) => value === option.value)?.name ?? option.value };
}

/** What the agent calls the option's value. */
export const nameOfValue = (option: SessionOption): string => (typeof option.value === 'boolean' ? (option.value ? 'on' : 'off') : valueOf(option)?.name ?? '');

export function describeInfo(info: AgentInfo, { images, isOpen }: Pick<SessionInfo, 'images' | 'isOpen'>): SessionInfo {
  const options = shownOptions(info);
  return {
    title: info.title, commands: info.commands, context: info.context, totalTokens: info.totalTokens, options, images, isOpen,
    model: valueOf(findOption(options, 'model')) ?? info.model,
    mode: valueOf(findOption(options, 'mode'))?.name ?? null
  };
}

/** The request that sets an option. Throws when the agent does not offer the option or the value. */
export function optionRequest(info: AgentInfo, sessionId: string, optionId: unknown, value: unknown): { method: string; params: any } {
  const option = shownOptions(info).find(({ id }) => id === optionId);
  if (!option) throw new Error('The agent no longer offers this option.');
  const isSwitch = typeof option.value === 'boolean';
  if (isSwitch ? typeof value !== 'boolean' : !option.choices.some((choice) => choice.value === value)) {
    throw new Error(`The agent does not offer this value for "${option.name}".`);
  }
  if (option === info.modes) return { method: 'session/set_mode', params: { sessionId, modeId: value } };
  return { method: 'session/set_config_option', params: { sessionId, configId: option.id, ...(isSwitch ? { type: 'boolean' } : {}), value } };
}

/** The agent took the value. It answers with every option, because one can change another. */
export function optionWasSet(info: AgentInfo, optionId: string, value: string | boolean, result: any): AgentInfo {
  if (list(result?.configOptions).length > 0) return readSetup(info, { configOptions: result.configOptions });
  // `session/set_mode` answers with nothing, and so do some agents here although ACP asks for the list.
  const set = (option: SessionOption) => (option.id === optionId ? { ...option, value } : option);
  return info.options.length > 0 || !info.modes ? { ...info, options: info.options.map(set) } : { ...info, modes: set(info.modes) };
}

/**
 * Words for the chat when the agent changed its mode, or stopped asking, without the user. Empty when it did not.
 * `asked` is what the user is changing at the moment.
 */
export function changeRemark(agentName: string, before: AgentInfo, after: AgentInfo, asked: AskedOption | null): string {
  const old = shownOptions(before);
  return shownOptions(after).flatMap((option) => {
    const was = old.find(({ id }) => id === option.id);
    const isOwn = asked?.optionId === option.id && asked.value === option.value;
    const isUnasked = actsUnasked(option);
    if (!was || was.value === option.value || isOwn || (kindOf(option) !== 'mode' && !isUnasked)) return [];
    return [`${agentName} changed "${option.name}" by itself, from "${nameOfValue(was)}" to "${nameOfValue(option)}".${isUnasked ? ' It may now act without asking you.' : ''}`];
  }).join(' ');
}
