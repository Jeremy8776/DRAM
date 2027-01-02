/**
 * Reads one command that the user wrote: a text for the message box, with a few lines about it above. Pure.
 *
 * A command can write in the message box and run commands that DRAM already has. It cannot send a message or start a
 * program. Neither may be added without asking Jeremy.
 */
import { COMMAND_NAME } from '../../shared/shortcuts.js';
import type { OwnCommand } from '../../shared/types/own-commands.js';
import { readOneLine } from '../user-text.js';

/** What stands before the name of the file, so that a command of the user never has the name of one of DRAM. */
export const OWN = 'command-';
const FIELDS = ['title', 'words', 'run'];
const MAX_TITLE = 60;
const MAX_WORDS = 200;
const MAX_RUN = 10;
const LINE = '---';

export const EXAMPLE = `${LINE}
title: Explain it simply
words: example
run: new-chat
${LINE}
Explain this to me in simple words, with one example:
`;

/** The lines about the command, and the text below them. A file without such lines is all text. */
function split(file: string): { about: string[]; text: string } {
  const lines = file.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (lines[0].trimEnd() !== LINE) return { about: [], text: lines.join('\n') };
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === LINE);
  if (end < 0) throw new Error(`The lines about the command must end with a line that has only ${LINE}.`);
  return { about: lines.slice(1, end), text: lines.slice(end + 1).join('\n') };
}

function readAbout(lines: string[]): Record<string, string> {
  const about: Record<string, string> = {};
  for (const line of lines) {
    if (!line.trim()) continue;
    const [, field, value] = /^\s*([^:]*?)\s*:(.*)$/.exec(line) ?? [];
    if (field === undefined) throw new Error(`"${line.trim().slice(0, 40)}" must be a name and a value, such as "title: Explain it simply".`);
    if (!FIELDS.includes(field)) throw new Error(`DRAM does not know "${field.slice(0, 40)}". It knows ${FIELDS.join(', ')}.`);
    if (Object.hasOwn(about, field)) throw new Error(`"${field}" is there twice.`);
    // People who know this way of writing from elsewhere put quotes around a value.
    about[field] = value.trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return about;
}

function readRun(value: string): string[] {
  const names = value.split(',').map((name) => name.trim()).filter(Boolean);
  if (names.length > MAX_RUN) throw new Error(`"run" can have ${MAX_RUN} commands at most.`);
  const wrong = names.find((name) => !COMMAND_NAME.test(name));
  if (wrong !== undefined) throw new Error(`"${wrong.slice(0, 40)}" in "run" is not the name of a command. Write for example "run: new-chat, show-changes".`);
  // Two that run each other would never end.
  const own = names.find((name) => name.startsWith(OWN));
  if (own) throw new Error(`"run" has "${own}", and a command of yours cannot run another one.`);
  return names;
}

/** `id` gives the title when the file has none. Throws with what is wrong, in words for the user. */
export function readCommand(id: string, file: string): OwnCommand {
  const { about, text } = split(file);
  const { title, words, run = '' } = readAbout(about);
  const command = {
    title: title === undefined ? `${id[0].toUpperCase()}${id.slice(1).replaceAll('-', ' ')}` : readOneLine(title, 'title', MAX_TITLE),
    words: words ? readOneLine(words, 'words', MAX_WORDS) : '',
    run: readRun(run),
    text: text.trim() || null
  };
  if (!command.text && !command.run.length) throw new Error('It does nothing yet. Write the text for the message box, or "run:" with the names of commands.');
  return command;
}
