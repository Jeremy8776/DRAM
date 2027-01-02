/**
 * Changes the user's list of tool servers from Settings. The file stays the only place where the list is.
 *
 * Invariants:
 * - Only the entry in question changes. Everything else in the file, also what DRAM does not know, stays.
 * - A file with a mistake is never written, and neither is an entry that DRAM could not use.
 * - Saving approves nothing. DRAM still asks before the first use, and after each change.
 * - A value that looks like a key never goes to the interface. A key from the form is kept encrypted, and the
 *   file gets only a name for it, unless the user chose plain text.
 */
import { createHash, randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { ToolServerForm, ToolValue } from '../../shared/types/tools.js';
import { KeyedQueue } from '../keyed-queue.js';
import { isObject, readEntries, readServer } from './tool-server-list.js';
import { isPlainKey } from './tool-servers.js';

const MAX_SECRET_NAME = 60;
/** What the form sets. Anything else in an entry is the user's own, and stays. */
const FORM_FIELDS = ['type', 'command', 'args', 'env', 'url', 'headers'];

export interface ToolServerFileDeps {
  file: string;
  /** Takes back the approval of a server that is gone, so that another one cannot get it with its name. */
  askAgain(name: string): Promise<void>;
  secrets: { names(): string[]; canKeep(): boolean; set(name: string, value: string): Promise<boolean>; forget(name: string): Promise<boolean> };
}

type Entries = Record<string, unknown>;

const printOf = (entry: unknown) => createHash('sha256').update(JSON.stringify(entry)).digest('hex');

/** Written in the way the file was: its indent, its line ends and its first bytes. */
function layOut(before: string, value: unknown): string {
  const indent = before.match(/^[\uFEFF\s]*\{\r?\n([ \t]+)/)?.[1] ?? '  ';
  const text = `${JSON.stringify(value, null, indent)}\n`;
  return (before.startsWith('\uFEFF') ? '\uFEFF' : '') + (before.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
}

/** Beside the real file first, so that a crash cannot leave half a list. A link stays a link. */
async function write(file: string, text: string): Promise<void> {
  const real = await fs.realpath(file).catch(() => file);
  const draft = `${real}.${randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(real), { recursive: true });
    const mode = await fs.stat(real).then((stat) => stat.mode & 0o777, () => 0o600);
    await fs.writeFile(draft, text, { mode });
    await fs.rename(draft, real);
  } catch (err) {
    throw new Error(`DRAM could not write ${file} (${err.code ?? err.message}). Nothing changed.`);
  } finally {
    await fs.rm(draft, { force: true });
  }
}

const require = (entries: Entries, name: string): unknown => {
  if (!Object.hasOwn(entries, name)) throw new Error(`"${name}" is not in the file any more.`);
  return entries[name];
};

/** The same order as before, with this entry in the old one's place, or at the end. */
function put(entries: Entries, was: string | null, name: string, entry: unknown): Entries {
  const all = Object.entries(entries);
  const at = was === null ? all.length : all.findIndex(([each]) => each === was);
  all.splice(at, 1, [name, entry]);
  return Object.fromEntries(all);
}

function checkNames(values: ToolValue[], isLocal: boolean): void {
  const seen = new Set<string>();
  for (const { name } of values) {
    const key = isLocal ? name : name.toLowerCase();
    if (seen.has(key)) throw new Error(`${isLocal ? 'The variable' : 'The header'} "${name}" is there twice.`);
    seen.add(key);
  }
}

/** A free name for a secret, made from the server and the value that it is for. */
export function newSecretName(server: string, value: string, taken: string[]): string {
  const words = `${server}_${value}`.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^[^A-Z]+|_+$/g, '');
  const name = words.slice(0, MAX_SECRET_NAME) || 'SECRET';
  let free = name;
  for (let count = 2; taken.includes(free); count++) free = `${name}_${count}`;
  return free;
}

export class ToolServerFile {
  private deps: ToolServerFileDeps;
  private queue = new KeyedQueue();

  constructor(deps: ToolServerFileDeps) {
    this.deps = deps;
  }

  async form(name: string): Promise<ToolServerForm> {
    const { entries } = await this.read();
    const entry = require(entries, name);
    const { transport, command, args, url, values } = readServer(name, entry);
    // The form has one argument on each line.
    if (args.some((arg) => arg === '' || /[\r\n]/.test(arg))) throw new Error(`"${name}" has an argument that is empty or has a line break. Change this server in the file.`);
    return {
      was: name, print: printOf(entry), name, transport, command, args, url,
      values: Object.entries(values).map(([each, value]) => (isPlainKey(each, value) ? { name: each, value: '', kind: 'hidden' } : { name: each, value, kind: 'plain' }))
    };
  }

  async save(form: ToolServerForm): Promise<void> {
    const { was, name } = form;
    const { secrets } = this.deps;
    const kept: string[] = [];
    try {
      await this.edit(async (entries, text) => {
        const old = was === null ? {} : require(entries, was);
        if (was !== null && printOf(old) !== form.print) throw new Error(`"${was}" changed in the file while this was open. Close this, and open it again.`);
        if (name !== was && Object.hasOwn(entries, name)) throw new Error(`There is a tool server with the name "${name}" already.`);
        checkNames(form.values, form.transport === 'local');

        const toKeep = new Map<string, string>();
        const taken = [...secrets.names(), ...[...text.matchAll(/\$\{secret:(\w+)\}/g)].map(([, each]) => each)];
        const values = form.values.map(({ name: each, value, kind }) => {
          if (kind === 'plain') return [each, value];
          if (kind === 'hidden') return [each, this.hiddenValue(was, old, each)];
          if (!value || /[\r\n\0]/.test(value)) throw new Error(`The value of "${each}" must be one line of text.`);
          const secret = newSecretName(name, each, [...taken, ...toKeep.keys()]);
          toKeep.set(secret, value);
          return [each, `\${secret:${secret}}`];
        });
        const entry = this.entryOf(form, old as Entries, Object.fromEntries(values));
        try {
          readServer(name, entry);
        } catch (err) {
          throw new Error(`DRAM could not use this server: ${err.message}`);
        }

        if (toKeep.size > 0 && !secrets.canKeep()) throw new Error('This computer cannot encrypt now, so DRAM keeps no secrets.');
        for (const [secret, value] of toKeep) {
          if (!await secrets.set(secret, value)) throw new Error(`DRAM could not save the value of ${secret}, so nothing changed.`);
          kept.push(secret);
        }
        return put(entries, was, name, entry);
      });
    } catch (err) {
      for (const secret of kept) await secrets.forget(secret);
      throw err;
    }
    if (was !== null && was !== name) await this.deps.askAgain(was);
  }

  async turn(name: string, isOn: boolean): Promise<void> {
    await this.edit(async (entries) => {
      const entry = require(entries, name);
      if (!isObject(entry)) throw new Error(`The entry of "${name}" has a mistake. Put it right in the file.`);
      const { disabled: _disabled, ...rest } = entry;
      return put(entries, name, name, isOn ? rest : { ...rest, disabled: true });
    });
  }

  async remove(name: string): Promise<void> {
    await this.edit(async (entries) => {
      require(entries, name);
      return Object.fromEntries(Object.entries(entries).filter(([each]) => each !== name));
    });
    await this.deps.askAgain(name);
  }

  private hiddenValue(was: string | null, old: unknown, name: string): string {
    const values: Record<string, string> = was === null ? {} : readServer(was, old).values;
    if (!Object.hasOwn(values, name)) throw new Error(`The file has no value for "${name}". Type it again.`);
    return values[name];
  }

  private entryOf({ transport, command, args, url }: ToolServerForm, old: Entries, values: Record<string, string>): Entries {
    const own = Object.entries(old).filter(([field]) => !FORM_FIELDS.includes(field));
    const has = Object.keys(values).length > 0;
    return {
      ...(transport === 'local' ? { command, args, ...(has ? { env: values } : {}) } : { type: transport, url, ...(has ? { headers: values } : {}) }),
      ...Object.fromEntries(own)
    };
  }

  private async read() {
    const { file } = this.deps;
    try {
      const text = await fs.readFile(file, 'utf8').catch((err) => {
        if (err.code === 'ENOENT') return '{}';
        throw new Error(`cannot be read (${err.code})`);
      });
      return { text, ...readEntries(text) };
    } catch (err) {
      throw new Error(`${file} ${err.message}. Put that right in the file first.`);
    }
  }

  /** One change at a time, each on what the file says then. */
  private edit(change: (entries: Entries, text: string) => Promise<Entries>): Promise<void> {
    return this.queue.run('file', async () => {
      const { text, file, entries } = await this.read();
      await write(this.deps.file, layOut(text, { ...file, mcpServers: await change(entries, text) }));
    });
  }
}
