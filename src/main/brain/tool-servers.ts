/**
 * One list of tool servers (MCP) for every agent, in a plain file that the user owns.
 *
 * Invariants:
 * - A server is given to an agent only when the user approved exactly this entry. Any change to it asks again.
 * - A secret's value goes to the agent and nowhere else. No question, remark or approval holds one.
 * - A chat keeps the servers it opened with for as long as it is open. A change is for chats that open later.
 * - The file is read each time it is needed, so a saved change counts at once. A file with a mistake changes
 *   nothing: the last good list stays in use.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { ToolOverview, ToolServerAction, ToolServerSummary } from '../../shared/types/tools.js';
import { looksSecret } from '../../shared/secret-words.js';
import { KeyedQueue } from '../keyed-queue.js';
import { redactSensitiveText } from '../redact.js';
import { shorten, visible } from '../engine/backends/acp-permission.js';
import type { PermissionQuestion } from '../engine/backends/acp-permission.js';
import { EMPTY_LIST, fillSecrets, isServerName, parseToolServers, secretsIn } from './tool-server-list.js';
import type { LeftOut, ToolServer, ToolServerList } from './tool-server-list.js';

const USE = 'use';
const MAX_CHATS = 200;
const ADDRESS_WITH_PASSWORD = /:\/\/[^/\s]*:[^/\s]*@/;
/** Shorter values could be part of any word, so they are not taken out of messages. */
const MIN_HIDDEN = 6;

/** A server that is approved and filled in. `target` is the full path of a program, or a web address. */
export interface ReadyToolServer {
  name: string;
  transport: ToolServer['transport'];
  target: string;
  args: string[];
  /** With the secrets filled in. Never show or log these. */
  values: Record<string, string>;
}

export interface ToolChat {
  id: string;
  agentName: string;
  /** False when the agent has this chat already, and DRAM only opens it again. */
  isNew: boolean;
  accepts: { http: boolean; sse: boolean };
}

type Ask = (question: PermissionQuestion) => Promise<string | null>;

export interface ToolServers {
  /** The servers for a chat that is about to open. `remarks` are for the user. */
  choose(chat: ToolChat, ask: Ask, signal: AbortSignal): Promise<{ servers: ReadyToolServer[]; remarks: string[] }>;
  /** What changed in the list since this chat opened, told once. */
  news(chatId: string): Promise<string | null>;
  /** Takes the values of secrets out of a text that comes from an agent. */
  hide(text: string): string;
  /** For Settings. `usedSecrets` has the servers that name each secret. */
  describe(): Promise<Pick<ToolOverview, 'file' | 'mistake' | 'servers'> & { usedSecrets: Record<string, string[]> }>;
  /** A server that is about to be tested. A yes to the test does not approve it. Null when the user says no. */
  readyForTest(name: string, ask: Ask, signal: AbortSignal): Promise<ReadyToolServer | null>;
  /** Takes the approval of a server back. */
  askAgain(name: string): Promise<void>;
  /** Makes an empty list when there is none, and returns where it is. */
  makeFile(): Promise<string>;
}

export interface ToolServerDeps {
  file: string;
  stateManager: any;
  findProgram(command: string): Promise<string | null>;
  /** `ask` gives null when the user gave no value, or when it could not be kept safely. `chatId` is null for a test. */
  secrets: { get(name: string): string | null; ask(name: string, serverName: string, chatId: string | null, signal: AbortSignal): Promise<string | null> };
}

interface FileState extends ToolServerList {
  /** What is wrong with the file as a whole. The servers are then the last good ones. */
  mistake: string | null;
}

/** One line of text with nothing hidden in it, so that a value cannot look like a line of DRAM's own. */
const oneLine = (text: string) => visible(text).replace(/[\n\t]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** People also write keys in the file itself. Such a value is never shown. */
export const isPlainKey = (name: string, value: string): boolean => secretsIn(value).length === 0
  && (looksSecret(name) || ADDRESS_WITH_PASSWORD.test(value) || redactSensitiveText(value) !== value);

/** A value as the user may see it. */
function shownValue(name: string, value: string): string {
  return isPlainKey(name, value) ? `(not shown here. It is in the file as plain text. Write \${secret:NAME} there, and DRAM keeps it encrypted)` : oneLine(value);
}

/** What a chat was told about: turning off a server counts, because it is then gone from `servers`. */
const printOf = ({ servers, leftOut }: ToolServerList) => JSON.stringify({ servers, leftOut });

/** A name that is not shown as it is written cannot be used to find its entry. */
const actionsFor = (name: string, isRight: boolean): ToolServerAction[] => (isServerName(name) ? [...(isRight ? ['change' as const] : []), 'turn', 'remove'] : []);

function hashOf({ name, transport, args, values }: ToolServer, target: string): string {
  const sorted = Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([name, transport, target, args, sorted])).digest('hex');
}

function detailOf({ transport, args, values }: ToolServer, target: string): string {
  const isLocal = transport === 'local';
  return shorten([
    isLocal ? `Program: ${oneLine(target)}` : `Address (${transport}): ${oneLine(target)}`,
    ...args.map((arg, i) => `Argument ${i + 1}: ${oneLine(arg)}`),
    ...Object.entries(values).map(([key, value]) => `${isLocal ? 'Variable' : 'Header'} ${oneLine(key)}: ${shownValue(key, value)}`)
  ].join('\n'));
}

export function toolServerQuestion(server: ToolServer, target: string, isChanged: boolean): PermissionQuestion {
  const { name, transport } = server;
  const isLocal = transport === 'local';
  const what = isLocal ? 'It runs this program on your computer, with your rights.' : 'What an agent sends to it leaves DRAM for this address.';
  return {
    title: isChanged ? 'This tool server changed. Use it?' : 'Use this tool server?',
    message: `"${name}" is in your list of tool servers${isChanged ? ', and it is not the same as when you approved it' : ''}. ${what} If you use it, every agent in DRAM can get its tools.`,
    detail: detailOf(server, target),
    raw: '',
    choices: [
      { id: 'no', label: 'Not in this chat', tone: 'no', lasting: false },
      { id: USE, label: 'Use it', tone: 'yes', lasting: true }
    ]
  };
}

/** Only for a server that is not approved as it is now. */
export function toolTestQuestion(server: ToolServer, target: string): PermissionQuestion {
  const what = server.transport === 'local'
    ? 'DRAM runs this program on your computer, with your rights. It asks for the names of its tools, and stops it.'
    : 'DRAM asks this address for the names of its tools.';
  return {
    title: 'Test this tool server?',
    message: `${what} No tool of "${server.name}" is used, and no agent gets it by this.`,
    detail: detailOf(server, target),
    raw: '',
    choices: [
      { id: 'no', label: 'Not now', tone: 'no', lasting: false },
      { id: USE, label: 'Test it', tone: 'yes', lasting: false }
    ]
  };
}

export function createToolServers({ file, stateManager, findProgram, secrets }: ToolServerDeps): ToolServers {
  let good: ToolServerList = EMPTY_LIST;
  const opened = new Map<string, { list: string; mistake: string | null }>();
  const used = new Set<string>();
  /** One chat at a time for each server, so that two chats do not ask about the same one. */
  const servers = new KeyedQueue();
  const writes = new KeyedQueue();

  async function read(): Promise<FileState> {
    try {
      const text = await fs.readFile(file, 'utf8').catch((err) => {
        if (err.code === 'ENOENT') return '{}';
        throw new Error(`cannot be read (${err.code})`);
      });
      good = parseToolServers(text);
      return { ...good, mistake: null };
    } catch (err) {
      const rest = good === EMPTY_LIST ? 'DRAM uses no tool servers until it is right.' : 'DRAM goes on with the last list that was right.';
      return { ...good, mistake: `The list of tool servers, ${file}, ${err.message}. ${rest}` };
    }
  }
  // At launch, so that there is a good list if the next save has a mistake.
  void read();

  const saved = (key: string, id: string) => {
    const all = stateManager.get(key) || {};
    return Object.hasOwn(all, id) ? all[id] : null;
  };
  /** Keeps the newest when there is a limit. */
  const save = (key: string, id: string, value: unknown, max = Infinity) => writes.run(key, async () => {
    const others = Object.entries(stateManager.get(key) || {}).filter(([each]) => each !== id);
    await stateManager.set(key, Object.fromEntries([...others, [id, value]].slice(-max)));
  });
  const forget = (key: string, id: string) => writes.run(key, async () => {
    await stateManager.set(key, Object.fromEntries(Object.entries(stateManager.get(key) || {}).filter(([each]) => each !== id)));
  });

  const targetOf = ({ transport, command, url }: ToolServer) => (transport === 'local' ? findProgram(command) : Promise.resolve(url));

  async function summaryOf(server: ToolServer): Promise<ToolServerSummary> {
    const { name, transport, command, url } = server;
    const place = transport === 'local' ? oneLine(command) : new URL(url).origin;
    const target = await targetOf(server);
    const can: ToolServerAction[] = ['change', 'turn', 'remove'];
    if (!target) return { name, place, can, state: 'unusable', why: 'DRAM could not find this program.' };
    // The older way needs a second connection that stays open. DRAM leaves that to the agents.
    if (transport !== 'sse') can.unshift('test');
    const approved = saved('toolApprovals', name);
    return { name, place, can, state: approved === null ? 'new' : approved === hashOf(server, target) ? 'approved' : 'changed' };
  }

  /** Gives the reason as text when the server cannot be used. */
  async function prepare(server: ToolServer, chat: ToolChat, ask: Ask, signal: AbortSignal): Promise<ReadyToolServer | string> {
    const { name, transport, command } = server;
    if (transport !== 'local' && !chat.accepts[transport]) return `${chat.agentName} cannot use tool servers over ${transport}.`;
    const target = await targetOf(server);
    if (!target) return `DRAM could not find the program "${visible(command)}".`;

    const hash = hashOf(server, target);
    const approved = saved('toolApprovals', name);
    if (approved !== hash) {
      if (await ask(toolServerQuestion(server, target, approved !== null)) !== USE || signal.aborted) return 'you did not choose to use it.';
      await save('toolApprovals', name, hash);
    }
    return fill(server, target, chat.id, signal);
  }

  /** Gives the reason as text when a secret is missing. */
  async function fill({ name, transport, args, values: written }: ToolServer, target: string, chatId: string | null, signal: AbortSignal): Promise<ReadyToolServer | string> {
    const found = new Map<string, string>();
    for (const secret of new Set(Object.values(written).flatMap(secretsIn))) {
      const value = secrets.get(secret) ?? await secrets.ask(secret, name, chatId, signal);
      if (!value || signal.aborted) return `the secret ${secret} is not saved in DRAM.`;
      found.set(secret, value);
      used.add(value);
    }
    const values = Object.fromEntries(Object.entries(written).map(([key, value]) => [key, fillSecrets(value, (secret) => found.get(secret)!)]));
    return { name, transport, target, args, values };
  }

  async function choose(chat: ToolChat, ask: Ask, signal: AbortSignal) {
    const { mistake, ...list } = await read();
    const before: { names: string[]; told: string[] } = (!chat.isNew && saved('chatTools', chat.id)) || { names: [], told: [] };
    const ready: ReadyToolServer[] = [];
    const leftOut: LeftOut[] = [...list.leftOut];
    for (const server of list.servers) {
      if (signal.aborted) break;
      const result = await servers.run(server.name, () => prepare(server, chat, ask, signal), signal).catch((err) => {
        if (signal.aborted) return 'the chat was stopped.';
        throw err;
      });
      if (typeof result === 'string') leftOut.push({ name: server.name, why: result });
      else ready.push(result);
    }
    if (signal.aborted) return { servers: [], remarks: [] };

    const names = ready.map(({ name }) => name);
    const gone = before.names.filter((name) => !names.includes(name)).map((name) => `"${name}"`);
    const remarks = [
      ...(mistake ? [mistake] : []),
      ...leftOut.map(({ name, why }) => `The tool server "${oneLine(name).slice(0, 64)}" is left out of this chat: ${why}`),
      ...(gone.length > 0 ? [`This chat had ${gone.join(', ')} before. Some agents keep a tool server that they were given. Open a new chat to be sure that it is gone.`] : [])
    ];
    opened.set(chat.id, { list: printOf(list), mistake });
    if (names.length + before.names.length + remarks.length > 0) await save('chatTools', chat.id, { names, told: remarks }, MAX_CHATS);
    // A chat that opens again after each restart must not fill up with the same remark.
    return { servers: ready, remarks: remarks.filter((remark) => !before.told.includes(remark)) };
  }

  return {
    choose,
    async news(chatId) {
      const known = opened.get(chatId);
      if (!known) return null;
      const { mistake, ...list } = await read();
      const now = { list: printOf(list), mistake };
      opened.set(chatId, now);
      if (mistake) return mistake === known.mistake ? null : mistake;
      return now.list === known.list ? null : 'The list of tool servers changed. This chat keeps the ones that it opened with. New chats get the new list.';
    },
    hide: (text) => [...used].filter(({ length }) => length >= MIN_HIDDEN).reduce((rest, value) => rest.replaceAll(value, '(secret)'), text),
    async describe() {
      const { servers: all, leftOut, off, mistake } = await read();
      const usedSecrets: Record<string, string[]> = {};
      const named = [...all.map(({ name, values }) => ({ name, secrets: Object.values(values).flatMap(secretsIn) })), ...off];
      for (const { name, secrets: names } of named) for (const secret of new Set(names)) (usedSecrets[secret] ??= []).push(oneLine(name));
      return {
        file,
        mistake,
        servers: [
          ...await Promise.all(all.map(summaryOf)),
          ...leftOut.map(({ name, why }) => ({ name: oneLine(name).slice(0, 64), state: 'unusable' as const, why, can: actionsFor(name, false) })),
          ...off.map(({ name, isRight }) => ({ name: oneLine(name).slice(0, 64), state: 'off' as const, can: actionsFor(name, isRight) }))
        ],
        usedSecrets
      };
    },
    async readyForTest(name, ask, signal) {
      const server = (await read()).servers.find((each) => each.name === name);
      if (!server) throw new Error(`"${name}" is not in the list any more, or it is turned off.`);
      if (server.transport === 'sse') throw new Error('DRAM cannot test a server over SSE.');
      const target = await targetOf(server);
      if (!target) throw new Error(`DRAM could not find the program "${visible(server.command)}".`);
      if (saved('toolApprovals', name) !== hashOf(server, target) && await ask(toolTestQuestion(server, target)) !== USE) return null;
      const ready = await fill(server, target, null, signal);
      if (typeof ready === 'string') throw new Error(`DRAM did not test "${name}": ${ready}`);
      return ready;
    },
    askAgain: (name) => forget('toolApprovals', name),
    async makeFile() {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '{\n  "mcpServers": {}\n}\n', { flag: 'wx' }).catch((err) => { if (err.code !== 'EEXIST') throw err; });
      return file;
    }
  };
}
