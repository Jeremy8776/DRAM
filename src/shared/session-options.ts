/**
 * Reads what an agent's options are for. Main and the interface both use it. Pure.
 *
 * ACP has no field that says whether a mode asks the user first, so this looks for it in the agent's own words.
 * shortcut: English words only, and a wrong warning is possible. Replace it when ACP gets a field for this.
 */
import type { SessionOption } from './types/session-info.js';

const KINDS = ['mode', 'model', 'model_config', 'speed', 'thought_level'];
/** These change how the agent thinks, not what it may do. */
const TUNING = ['model', 'model_config', 'speed', 'thought_level'];

/** ACP says that the category is only a hint, so the usual id counts too. Null for a kind that DRAM does not know. */
export function kindOf({ category, id }: Pick<SessionOption, 'category' | 'id'>): string | null {
  return [category, id].find((word) => word && KINDS.includes(word)) ?? null;
}

const WORD = '(?:(?!and\\b|but\\b|or\\b)[\\w-]+ )';
const NEVER_UNASKED = new RegExp(`\\b(?:not|never|no|nothing|cannot) ${WORD}{0,5}without\\b[^.;,]*`, 'g');
const UNASKED = [
  new RegExp(`\\b(?:without|skip\\w*|bypass\\w*|disable[sd]?|never|no|not) ${WORD}{0,3}(?:ask\\w*|prompt\\w*|permissions?\\b(?! to\\b)|approvals?|approving|confirm\\w*)`),
  /\bauto(?:matically)?[- ]?(?:approv|accept|allow|confirm)/,
  /\b(?:yolo|autonomous(?:ly)?|unattended|unrestricted|full access)\b/
];

/** True when these words say that the agent works without asking first. */
export function saysUnasked(...words: string[]): boolean {
  const text = words.join('. ')
    .replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    .replace(/can['’]?t\b/g, 'cannot').replace(/n['’]t\b|(?<=\bdo)nt\b/g, ' not').replace(/[ _]+/g, ' ')
    // "Never edits without asking" is the opposite.
    .replace(NEVER_UNASKED, '');
  return UNASKED.some((pattern) => pattern.test(text));
}

/** True when the agent may act without asking the user while this option has this value. */
export function actsUnasked(option: SessionOption, value = option.value): boolean {
  if (TUNING.includes(kindOf(option) ?? '')) return false;
  if (typeof value === 'boolean') return value && saysUnasked(option.name, option.description);
  const choice = option.choices.find((each) => each.value === value);
  return choice ? saysUnasked(choice.name, choice.description, choice.value) : false;
}
