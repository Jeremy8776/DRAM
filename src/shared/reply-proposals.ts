/**
 * What an agent proposes at the end of a reply: lines for the user's memory (memory-line.ts), and skills. A skill is a
 * code block with the word "skill" that holds a whole `SKILL.md`. Any engine that writes text can do that. Pure.
 *
 * Invariant: a block that DRAM cannot offer as it is stays in the text, so nothing that the agent said gets lost.
 */
import { splitMemory } from './memory-line.js';
import type { SplitReply } from './memory-line.js';
import { readSkill } from './skill-format.js';

/** As much as DRAM reads of a skill to know its name. A longer one is not something that a user reads before a press. */
export const MAX_SKILL = 16 * 1024;

/** For an agent. Four marks, because a skill often has code blocks of its own. */
export const SKILL_SHAPE = 'Put it at the end of your reply, in a code block that starts with ````skill and ends with ````. The block holds a whole SKILL.md: a line with ---, a line "name:" with a short name in lower-case letters and hyphens, a line "description:" with what it does and when to use it, a line with ---, and then the steps in general words, with what can go wrong and how to avoid it. Leave out keys, passwords, private facts and the details of this one task.';

const FENCE = /^\s{0,3}(`{3,})\s*([^`]*)$/;
/** Marks that are not seen could make a skill say something else than the user reads. Line ends and tabs are fine. */
const HIDDEN = /[^\P{C}\n\t]/u;
/** Windows has devices with these names, and a folder with one cannot be opened everywhere. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/;

export interface SkillProposal {
  name: string;
  description: string;
  /** The whole file, with a line end. */
  text: string;
}

/** Null when it is no skill that DRAM can save as it is. */
export function proposalOf(value: unknown): SkillProposal | null {
  if (typeof value !== 'string' || value.length > MAX_SKILL) return null;
  const text = `${value.replace(/\r\n?/g, '\n').trim()}\n`;
  if (HIDDEN.test(text)) return null;
  try {
    // Without a folder there is no other name to fall back to.
    const { name, description } = readSkill('', text);
    return name && !DEVICE.test(name) ? { name, description, text } : null;
  } catch {
    return null;
  }
}

/**
 * Where the code block that begins at `from` ends, or -1 when it does not. Inside a block with three marks, one with a
 * language after its marks is taken as a block in the block, because agents forget to use four.
 */
function endOf(lines: string[], from: number, marks: number): number {
  let inside = 0;
  for (let at = from + 1; at < lines.length; at++) {
    const [, found, info] = FENCE.exec(lines[at]) ?? [];
    if (!found || found.length < marks) continue;
    if (info.trim()) inside++;
    else if (inside === 0) return at;
    else inside--;
  }
  return -1;
}

export interface Proposals extends SplitReply {
  skills: SkillProposal[];
}

export function splitProposals(reply: string): Proposals {
  if (!/`{3}\s*skill/i.test(reply)) return { ...splitMemory(reply), skills: [] };
  const lines = reply.split('\n').map((line) => line.replace(/\r$/, ''));
  const skills = new Map<string, SkillProposal>();
  const rest: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    const [, marks, info] = FENCE.exec(lines[at]) ?? [];
    const end = marks ? endOf(lines, at, marks.length) : at;
    // One that has no end is still coming in, or was cut off.
    const last = end < 0 ? lines.length - 1 : end;
    const skill = marks && end > 0 && info.trim().toLowerCase() === 'skill' ? proposalOf(lines.slice(at + 1, end).join('\n')) : null;
    if (skill) skills.set(skill.text, skill);
    else rest.push(...lines.slice(at, last + 1));
    at = last;
  }
  return { ...splitMemory(skills.size ? rest.join('\n').trimEnd() : reply), skills: [...skills.values()] };
}
