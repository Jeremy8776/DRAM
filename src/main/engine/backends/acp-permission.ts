/**
 * Words an ACP permission request for the user, and turns the user's answer into an ACP outcome.
 * Pure. The answer is "no" unless the user clearly said yes: a closed dialog, a timeout or an error
 * never approves anything.
 */
import { changedLines } from '../../../shared/message-parts.js';
import { blockText, toolCommand } from './acp-translate.js';
import type { ToolCall } from './acp-translate.js';

export interface PermissionQuestion {
  title: string;
  message: string;
  detail: string;
  /** The tool's input, word for word. Empty when the agent sent none. */
  raw: string;
  /**
   * What a "yes" can do to the user's files, as far as the agent says: change them, maybe change them, or only read.
   * Left out for a question that is not about one action of an agent.
   */
  effect?: 'edits' | 'unsure' | 'reads';
  /** What to call `raw`, when it is not something that the agent sent. */
  rawLabel?: string;
  choices: PermissionChoice[];
}

export interface PermissionChoice {
  id: string;
  label: string;
  tone: 'yes' | 'no';
  /** Goes on after this action. */
  lasting: boolean;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

const MAX_DETAIL_CHARS = 20_000;
const MAX_LABEL_CHARS = 200;
/** Characters that are invisible or reorder text. They could make a command look like another one. */
const HIDDEN_CHARS = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** Text from outside, with everything that could hide or reorder it written out. */
export function visible(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(HIDDEN_CHARS, (char) => `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`);
}

function diffLines(oldText: string, newText: string): string {
  const { before, after } = changedLines(oldText, newText);
  return [...before.map((line) => `- ${line}`), ...after.map((line) => `+ ${line}`)].join('\n');
}

function describeContent(item: any): string {
  if (item?.type === 'diff') return `${item.path}\n${diffLines(item.oldText || '', item.newText || '')}`;
  return item?.type === 'content' ? blockText(item.content) : '';
}

/** What the agent lets the user answer, in its own words. Anything that is not a proper option is left out. */
function readChoices(options: PermissionOption[]): PermissionChoice[] {
  return options
    .filter((option) => typeof option?.optionId === 'string' && /^(allow|reject)_(once|always)$/.test(option.kind))
    .map(({ optionId, name, kind }) => ({
      id: optionId,
      label: visible(String(name || optionId)).slice(0, MAX_LABEL_CHARS),
      tone: kind.startsWith('allow') ? 'yes' : 'no',
      lasting: kind.endsWith('always')
    }));
}

/** Another mode of the agent counts as an edit, because it may stop asking in there. */
const EDITS = ['edit', 'delete', 'move', 'switch_mode'];
const READS = ['read', 'search', 'think', 'fetch'];

function effectOf({ kind, content }: ToolCall): PermissionQuestion['effect'] {
  if (EDITS.includes(kind || '') || (content || []).some((item: any) => item?.type === 'diff')) return 'edits';
  return READS.includes(kind || '') ? 'reads' : 'unsure';
}

/**
 * Returns null when the agent gave no way to say yes, so there is nothing to ask. `folder` is where the action happens,
 * when that is not the folder of the chat.
 */
export function permissionQuestion(agentName: string, call: ToolCall, options: PermissionOption[], folder = ''): PermissionQuestion | null {
  const choices = readChoices(options);
  if (!choices.some(({ tone }) => tone === 'yes')) return null;

  const command = toolCommand(call);
  const content = (call.content || []).map(describeContent).filter(Boolean);
  const parts = [
    folder ? `In the folder ${folder}` : '',
    command ? `$ ${command}` : '',
    ...(call.locations || []).map((location) => location.path),
    // Agents often repeat the command in the content.
    ...content.filter((text) => !command || !text.includes(command))
  ].filter(Boolean);

  // Several ways to say yes to the same thing make a question, not a permission.
  const isQuestion = choices.filter(({ tone, lasting }) => tone === 'yes' && !lasting).length > 1;
  const subject = visible(call.title || call.kind || 'run a tool');
  return {
    title: isQuestion ? `${agentName} has a question` : 'Allow this action?',
    message: isQuestion ? subject : `${agentName} wants to: ${subject}`,
    detail: shorten(visible([...new Set(parts)].join('\n\n'))),
    // The lines above leave out some arguments, and join a list into one line.
    effect: effectOf(call),
    raw: call.rawInput === undefined ? '' : shorten(visible(JSON.stringify(call.rawInput, null, 2))),
    choices
  };
}

export function shorten(text: string): string {
  const hidden = text.length - MAX_DETAIL_CHARS;
  return hidden > 0 ? `WARNING: ${hidden} more characters are not shown.\n\n${text.slice(0, MAX_DETAIL_CHARS)}` : text;
}

/** `choice` is the option the user pressed, or null for none. A lasting answer is never picked for the user. */
export function permissionOutcome(choice: string | null, options: PermissionOption[]) {
  const option = options.find((each) => choice !== null && each?.optionId === choice)
    || options.find((each) => each?.kind === 'reject_once');
  return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
}
