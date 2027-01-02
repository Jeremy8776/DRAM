/**
 * Keys as text, such as "Ctrl+Shift+F": in the user's file, in a key press, and on screen.
 *
 * Pure. "Ctrl" is the main key of the system, so it means Cmd on a Mac. Keys that people need to type and to edit
 * text are refused.
 */
/** What the user set, by the name of a command. Null means no keys. What is not in it keeps DRAM's own keys. */
export type Shortcuts = Record<string, string | null>;

const NAMED = ['Enter', 'Tab', 'Space', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const SYMBOLS: Record<string, string> = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: '\'', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`' };
const RESERVED = new Set(['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Y', 'Ctrl+Z', 'Ctrl+Shift+V', 'Ctrl+Shift+Z', 'Alt+F4']);
/** The lasting name of a command, as the user's files have it. */
export const COMMAND_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_ENTRIES = 300;

const join = (ctrl: boolean, alt: boolean, shift: boolean, key: string) => [ctrl && 'Ctrl', alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');

function readKey(text: string): string | null {
  if (/^[a-z0-9]$/i.test(text) || /^f([1-9]|1\d|2[0-4])$/i.test(text)) return text.toUpperCase();
  if (Object.values(SYMBOLS).includes(text)) return text;
  return NAMED.find((name) => name.toLowerCase() === text.toLowerCase()) ?? null;
}

/** The one way in which these keys are written. Throws with what is wrong. */
export function readKeys(text: string): string {
  const parts = text.split('+').map((part) => part.trim());
  const key = readKey(parts.pop()!);
  const held = parts.map((part) => (/^(cmd|command|ctrl|control)$/i.test(part) ? 'Ctrl' : /^(alt|option)$/i.test(part) ? 'Alt' : /^shift$/i.test(part) ? 'Shift' : null));
  if (!key || held.includes(null) || new Set(held).size < held.length) throw new Error(`"${text.slice(0, 40)}" is not a set of keys. Write for example "Ctrl+Shift+F".`);
  const keys = join(held.includes('Ctrl'), held.includes('Alt'), held.includes('Shift'), key);
  if (!held.includes('Ctrl') && !held.includes('Alt') && !/^F\d/.test(key)) throw new Error(`"${keys}" needs Ctrl or Alt, because you type with it.`);
  if (RESERVED.has(keys)) throw new Error(`"${keys}" is for the text that you write, or for the window.`);
  return keys;
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> & { getModifierState?(name: string): boolean };

function keyOf({ key, code }: KeyPress): string | null {
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  // The plus has a key of its own on some keyboards, and is beside the minus on all of them.
  if (key === '+') return '=';
  // A keyboard with other letters, where the place of the key is all there is.
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  return readKey(key === ' ' ? 'Space' : key) ?? SYMBOLS[code] ?? null;
}

/** The keys that were pressed, as in the file, or null while only Ctrl or the like is down. */
export function keysOf(event: KeyPress, isMac: boolean): string | null {
  // AltGr types characters, and Windows reports it as Ctrl and Alt.
  if (event.getModifierState?.('AltGraph')) return null;
  if (isMac ? event.ctrlKey : event.metaKey) return null;
  const key = keyOf(event);
  return key && join(isMac ? event.metaKey : event.ctrlKey, event.altKey, event.shiftKey, key);
}

/** As people on this system write it. */
export const showKeys = (keys: string, isMac: boolean): string => (isMac ? keys.replace('Ctrl', 'Cmd').replace('Alt', 'Option') : keys);

/** Reads what the file holds. Throws with what is wrong, in words for the user. */
export function readShortcuts(value: unknown): Shortcuts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('The file must be a list of commands and keys in { }.');
  const entries = Object.entries(value);
  if (entries.length > MAX_ENTRIES) throw new Error('The file has too many commands.');
  const used = new Map<string, string>();
  return Object.fromEntries(entries.map(([command, keys]) => {
    if (!COMMAND_NAME.test(command)) throw new Error(`"${command.slice(0, 40)}" is not the name of a command.`);
    if (keys === null) return [command, null];
    if (typeof keys !== 'string') throw new Error(`The keys of "${command}" must be text, such as "Ctrl+Shift+F", or null for none.`);
    const read = readKeys(keys);
    if (used.has(read)) throw new Error(`"${read}" is there twice, for "${used.get(read)}" and "${command}".`);
    used.set(read, command);
    return [command, read];
  }));
}
