/**
 * Reads what a skill says about itself: the lines at the top of its `SKILL.md`, as on https://agentskills.io/specification.
 * Pure. Only the name and the description are read. The agent reads the rest by itself when it needs the skill.
 *
 * shortcut: reads the few ways of YAML that people use for one text, not all of YAML. Add a YAML package when a real
 * skill cannot be read with this.
 */
export const MAX_DESCRIPTION = 1024;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_NAME = 64;
const LINE = '---';

export const EXAMPLE = `${LINE}
name: my-skill
description: Writes release notes. Use when the user asks for release notes or a list of changes.
${LINE}
# Release notes

1. Look at what changed since the last version.
2. Write one line for each change that a user can see, in plain words.
3. Leave out changes that only matter to developers.
`;

/** Marks that are not seen could hide something from the user that the agent still reads. */
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();

function readText(first: string, more: string[]): string {
  const value = first.trim();
  // A block, such as ">-", has its text in the lines below.
  if (/^[>|][+-]?\d?[+-]?(\s+#.*)?$/.test(value)) return more.join(' ');
  const whole = [value, ...more].join(' ').trim();
  const [, double] = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(whole) ?? [];
  if (double !== undefined) return double.replace(/\\(.)/g, (_all, char) => (char === 'n' || char === 't' ? ' ' : char));
  const [, single] = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(whole) ?? [];
  if (single !== undefined) return single.replaceAll("''", "'");
  return whole.replace(/\s#.*$/, '');
}

/** The value of a field at the top level, or an empty text. */
function field(lines: string[], name: string): string {
  const at = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (at < 0) return '';
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  return plain(readText(lines[at].slice(name.length + 1), (end < 0 ? rest : rest.slice(0, end)).map((line) => line.trim())));
}

/** `folder` is the name of its folder. Throws with what is wrong, in words for the user. */
export function readSkill(folder: string, text: string): { name: string; description: string } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === LINE);
  if (lines[0].trimEnd() !== LINE || end < 0) throw new Error(`The file must start with the lines about the skill, between two lines of ${LINE}.`);
  const about = lines.slice(1, end);
  const description = field(about, 'description');
  if (!description) throw new Error('It has no "description", so an agent cannot know when to use it.');
  const name = field(about, 'name');
  return {
    name: NAME.test(name) && name.length <= MAX_NAME ? name : plain(folder).slice(0, MAX_NAME),
    description: description.length > MAX_DESCRIPTION ? `${description.slice(0, MAX_DESCRIPTION)}...` : description
  };
}
