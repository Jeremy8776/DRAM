/**
 * Words an ACP permission request for the user, and turns the user's answer into an ACP outcome.
 * Pure. The answer is "no" unless the user clearly said yes: a closed dialog, a timeout or an error
 * never approves anything.
 */
import { blockText, toolCommand } from './acp-translate.js';
import type { ToolCall } from './acp-translate.js';

export interface PermissionQuestion {
  title: string;
  message: string;
  detail: string;
  confirmText: string;
  cancelText: string;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

const MAX_DETAIL_CHARS = 20_000;
/** Characters that are invisible or reorder text. They could make a command look like another one. */
const HIDDEN_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

function visible(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(HIDDEN_CHARS, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Only the lines that change, because the agent sends the whole file before and after. */
function diffLines(oldText: string, newText: string): string {
  const before = oldText ? oldText.split('\n') : [];
  const after = newText.split('\n');
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return [
    ...before.slice(start, before.length - end).map((line) => `- ${line}`),
    ...after.slice(start, after.length - end).map((line) => `+ ${line}`)
  ].join('\n');
}

function describeContent(item: any): string {
  if (item?.type === 'diff') return `${item.path}\n${diffLines(item.oldText || '', item.newText || '')}`;
  return item?.type === 'content' ? blockText(item.content) : '';
}

/** Prefer a yes that covers this action only. "Always" is offered only when it is the one choice. */
function allowOption(options: PermissionOption[]): PermissionOption | undefined {
  return options.find((option) => option.kind === 'allow_once') || options.find((option) => option.kind === 'allow_always');
}

/** Returns null when the agent gave no way to say yes, so there is nothing to ask. */
export function permissionQuestion(agentName: string, call: ToolCall, options: PermissionOption[]): PermissionQuestion | null {
  const allow = allowOption(options);
  if (!allow) return null;

  const command = toolCommand(call);
  const content = (call.content || []).map(describeContent).filter(Boolean);
  const parts = [
    command ? `$ ${command}` : '',
    ...(call.locations || []).map((location) => location.path),
    // Agents often repeat the command in the content.
    ...content.filter((text) => !command || !text.includes(command))
  ].filter(Boolean);
  if (parts.length === 0 && call.rawInput !== undefined) parts.push(JSON.stringify(call.rawInput, null, 2));

  const detail = visible([...new Set(parts)].join('\n\n'));
  const hidden = detail.length - MAX_DETAIL_CHARS;
  return {
    title: 'Allow this action?',
    message: `${agentName} wants to: ${visible(call.title || call.kind || 'run a tool')}`,
    detail: hidden > 0 ? `WARNING: ${hidden} more characters are not shown.\n\n${detail.slice(0, MAX_DETAIL_CHARS)}` : detail,
    confirmText: allow.kind === 'allow_once' ? 'Allow once' : 'Always allow',
    cancelText: 'Deny'
  };
}

export function permissionOutcome(approved: boolean, options: PermissionOption[]) {
  const choice = approved ? allowOption(options) : options.find((option) => option.kind === 'reject_once');
  return { outcome: choice ? { outcome: 'selected', optionId: choice.optionId } : { outcome: 'cancelled' } };
}
