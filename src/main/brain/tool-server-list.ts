/**
 * Reads the user's one list of tool servers (MCP), in the `mcpServers` shape that other tools use too:
 * `{ "mcpServers": { "name": { "command", "args", "env" } or { "type", "url", "headers" } } }`.
 *
 * Pure. Invariants:
 * - One bad entry is reported and left out. It never stops the others.
 * - A message never repeats a value from the file, because people put keys there.
 */
export type ToolTransport = 'local' | 'http' | 'sse';

export interface ToolServer {
  name: string;
  transport: ToolTransport;
  /** The program as written, or an empty string for a web address. */
  command: string;
  args: string[];
  /** The web address, or an empty string for a program. */
  url: string;
  /** Environment variables of a program, or headers for a web address. May hold `${secret:NAME}`. */
  values: Record<string, string>;
}

export interface LeftOut {
  name: string;
  why: string;
}

export interface ToolServerList {
  servers: ToolServer[];
  leftOut: LeftOut[];
  /** The user turned these off. `isRight` is false when one could not be used as it is now. */
  off: { name: string; secrets: string[]; isRight: boolean }[];
}

export const EMPTY_LIST: ToolServerList = { servers: [], leftOut: [], off: [] };

/** Plain letters, so that a name cannot hide anything in a question. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._/@-]{0,63}$/u;
const VARIABLE_NAME = /^[^=\s\p{C}]{1,200}$/u;
const HEADER_NAME = /^[\w!#$%&'*+.^`|~-]{1,200}$/;
const TRANSPORTS: Record<string, ToolTransport> = { stdio: 'local', http: 'http', 'streamable-http': 'http', sse: 'sse' };
const SECRET = /\$\{secret:([A-Za-z][A-Za-z0-9_]{0,63})\}/g;

export const isServerName = (name: string): boolean => NAME.test(name);
export const isSecretName = (name: string): boolean => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name);

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The names of the secrets that a value asks for. */
export const secretsIn = (text: string): string[] => [...text.matchAll(SECRET)].map(([, name]) => name);

export const fillSecrets = (text: string, get: (name: string) => string): string => text.replace(SECRET, (_all, name) => get(name));

function readValues(values: unknown, field: string, isName: RegExp): Record<string, string> {
  if (values === undefined) return {};
  if (!isObject(values)) throw new Error(`"${field}" must be a list of names and values.`);
  for (const [name, value] of Object.entries(values)) {
    if (!isName.test(name)) throw new Error(`"${field}" has a name that cannot be used.`);
    if (typeof value !== 'string') throw new Error(`"${name}" in "${field}" must be text, in quotes.`);
    if (/[\r\n\0]/.test(value)) throw new Error(`"${name}" in "${field}" has a line break.`);
    if (value.replace(SECRET, '').includes('${secret:')) {
      throw new Error(`"${name}" in "${field}" asks for a secret in the wrong way. Write \${secret:NAME}, with letters, digits and _ in the name.`);
    }
  }
  return values as Record<string, string>;
}

/** Throws with what is wrong with the entry. */
export function readServer(name: string, entry: unknown): ToolServer {
  if (!NAME.test(name)) throw new Error('its name must start with a letter or digit, and have 64 characters at most.');
  if (!isObject(entry)) throw new Error('its entry must be between { and }.');
  const transport = entry.type === undefined ? (entry.url === undefined ? 'local' : 'http') : TRANSPORTS[String(entry.type)];
  if (!transport) throw new Error('"type" must be stdio, http or sse.');

  // ACP has no place for these, so the server would run in another way than the user wrote.
  if (entry.cwd !== undefined) throw new Error('"cwd" cannot be used, because an agent cannot be told where to start a server. Use full paths.');
  if (transport === 'local') {
    const { command, args = [] } = entry;
    if (typeof command !== 'string' || !command.trim()) throw new Error('"command" is missing.');
    if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) throw new Error('"args" must be a list of texts.');
    // Other programs can read a command line, so a secret does not belong there.
    if ([command, ...args].some((text) => text.includes('${secret:'))) throw new Error('a secret can only be used in "env".');
    return { name, transport, command, args, url: '', values: readValues(entry.env, 'env', VARIABLE_NAME) };
  }
  const { url } = entry;
  if (typeof url !== 'string' || !URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error('"url" must be a web address.');
  if (url.includes('${secret:')) throw new Error('a secret can only be used in "headers".');
  return { name, transport, command: '', args: [], url, values: readValues(entry.headers, 'headers', HEADER_NAME) };
}

/** The whole file and its list, as written. Throws when they cannot be read. */
export function readEntries(text: string): { file: Record<string, unknown>; entries: Record<string, unknown> } {
  let file: unknown;
  try {
    file = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    // The parser's own message quotes the file, so only the place is used.
    const line = String(err.message).match(/\(line (\d+)/)?.[1];
    throw new Error(`is not valid JSON${line ? `. Look at line ${line}` : ''}`);
  }
  const entries = isObject(file) ? file.mcpServers ?? {} : null;
  if (!isObject(file) || !isObject(entries)) throw new Error('has no "mcpServers" list between { and }');
  return { file, entries };
}

function isRight(name: string, entry: unknown): boolean {
  try {
    readServer(name, entry);
    return true;
  } catch {
    return false;
  }
}

/** Throws when the file as a whole cannot be read. */
export function parseToolServers(text: string): ToolServerList {
  const list: ToolServerList = { servers: [], leftOut: [], off: [] };
  for (const [name, entry] of Object.entries(readEntries(text).entries)) {
    if (isObject(entry) && entry.disabled === true) {
      list.off.push({ name, secrets: secretsIn(JSON.stringify(entry)), isRight: isRight(name, entry) });
      continue;
    }
    try {
      list.servers.push(readServer(name, entry));
    } catch (err) {
      list.leftOut.push({ name, why: err.message });
    }
  }
  return list;
}
