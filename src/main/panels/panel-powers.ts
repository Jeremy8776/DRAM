/**
 * Does what a panel asks for, after it checked that the user allowed it.
 *
 * Invariant: everything that comes in here is from code that nobody checked. Each value is looked at before it is used,
 * and a panel gets only what its powers name.
 */
import fs from 'fs/promises';
import path from 'path';
import type { PanelAsk } from '../../shared/types/panels.js';
import { writeWhole } from '../json-file.js';
import { KeyedQueue } from '../keyed-queue.js';
import { hostsIn } from './panel-format.js';
import type { PanelRun, Panels } from './panels.js';

const MAX_SAVED = 1024 * 1024;
const MAX_TEXT = 20_000;
const MAX_SENT = 1024 * 1024;
const MAX_ANSWER = 5 * 1024 * 1024;
const MAX_AT_ONCE = 6;
const MAX_STEPS = 5;
const WAIT_MS = 30_000;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

export interface PanelAnswer {
  ok: boolean;
  status: number;
  type: string;
  text: string;
}

export interface PowerDeps {
  panels: Pick<Panels, 'powersOf'>;
  /** Where panels keep their data: one file for each, outside its own folder, so that saving is no change of the panel. */
  dataFolder: string;
  askPage(run: PanelRun, ask: PanelAsk): Promise<unknown>;
  fetch?: typeof fetch;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readRequest(value: unknown): { url: string; init: { method: string; headers: Record<string, string>; body?: string } } {
  if (!isObject(value) || typeof value.url !== 'string') throw new Error('panel.fetch needs a web address.');
  const { url, options = {} } = value;
  if (!isObject(options)) throw new Error('The second value of panel.fetch must be { method, headers, body }.');
  const { method = 'GET', headers = {}, body } = options;
  if (typeof method !== 'string' || !METHODS.includes(method.toUpperCase())) throw new Error(`"method" must be one of ${METHODS.join(', ')}.`);
  if (!isObject(headers) || Object.keys(headers).length > 50 || !Object.values(headers).every((each) => typeof each === 'string')) throw new Error('"headers" must be names with text.');
  if (body !== undefined && (typeof body !== 'string' || body.length > MAX_SENT)) throw new Error('"body" must be text of at most 1 MB. Use JSON.stringify for an object.');
  return { url, init: { method: method.toUpperCase(), headers: headers as Record<string, string>, ...(body === undefined ? {} : { body: body as string }) } };
}

async function readAnswer(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MAX_ANSWER) throw new Error('The answer is larger than 5 MB.');
    parts.push(part);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export class PanelPowers {
  private queue = new KeyedQueue();
  private fetching = new Map<string, number>();

  constructor(private deps: PowerDeps) { }

  async use(run: PanelRun, what: unknown, value: unknown): Promise<unknown> {
    switch (what) {
      case 'powers': return this.deps.panels.powersOf(run);
      case 'read-chat':
        this.need(run, what);
        return this.deps.askPage(run, { kind: 'read-chat' });
      case 'write-message':
        this.need(run, what);
        if (typeof value !== 'string' || !value.trim() || value.length > MAX_TEXT) throw new Error(`panel.writeMessage needs text of at most ${MAX_TEXT} characters.`);
        await this.deps.askPage(run, { kind: 'write-message', text: value, panel: run.content.info.name });
        return undefined;
      case 'load':
        this.need(run, 'save');
        return this.queue.run(run.panelId, () => this.load(run));
      case 'save': {
        this.need(run, 'save');
        const text = JSON.stringify(value, null, 2);
        if (text === undefined) throw new Error('panel.save needs a value that can be written as JSON.');
        if (Buffer.byteLength(text) > MAX_SAVED) throw new Error('A panel can keep at most 1 MB.');
        return this.queue.run(run.panelId, () => writeWhole(this.fileOf(run), `${text}\n`));
      }
      case 'fetch': return this.fetch(run, value);
      default: throw new Error('DRAM has nothing with this name for a panel.');
    }
  }

  private need(run: PanelRun, power: string): void {
    if (this.deps.panels.powersOf(run).includes(power)) return;
    throw new Error(run.content.info.powers.includes(power)
      ? `The user has not given this panel the power "${power}".`
      : `This panel has not asked for the power "${power}". Add it to "powers" in panel.json.`);
  }

  private fileOf({ panelId }: PanelRun): string {
    return path.join(this.deps.dataFolder, `${panelId}.json`);
  }

  private async load(run: PanelRun): Promise<unknown> {
    try {
      return JSON.parse((await fs.readFile(this.fileOf(run), 'utf8')).replace(/^\uFEFF/, ''));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw new Error(`The saved data in ${this.fileOf(run)} cannot be read: ${err.code ?? err.message}`);
    }
  }

  /** Throws when the address is not one that the user allowed. */
  private check(run: PanelRun, url: URL): void {
    if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('A panel can use only addresses that start with https://, without a port or a password in them.');
    this.need(run, `network:${url.hostname}`);
  }

  private async fetch(run: PanelRun, value: unknown): Promise<PanelAnswer> {
    const { url, init } = readRequest(value);
    if (!URL.canParse(url)) throw new Error('This is not a full web address.');
    this.check(run, new URL(url));
    const now = this.fetching.get(run.id) ?? 0;
    if (now >= MAX_AT_ONCE) throw new Error(`A panel can wait for at most ${MAX_AT_ONCE} answers at once.`);
    this.fetching.set(run.id, now + 1);
    const late = AbortSignal.timeout(WAIT_MS);
    try {
      return await this.follow(run, new URL(url), init, AbortSignal.any([run.stop.signal, late]));
    } catch (err) {
      if (late.aborted) throw new Error(`There was no answer within ${WAIT_MS / 1000} seconds.`);
      if (run.stop.signal.aborted) throw new Error('The panel was closed, or its powers were taken back.');
      throw err.cause ? new Error(`The server cannot be reached (${err.cause.code ?? err.cause.message}).`) : err;
    } finally {
      const left = (this.fetching.get(run.id) ?? 1) - 1;
      if (left) this.fetching.set(run.id, left);
      else this.fetching.delete(run.id);
    }
  }

  /** A server can send a request on to another one, so each step is checked as if the panel had asked for it. */
  private async follow(run: PanelRun, start: URL, first: RequestInit, signal: AbortSignal): Promise<PanelAnswer> {
    let url = start;
    let init = first;
    for (let step = 0; step <= MAX_STEPS; step++) {
      const response = await (this.deps.fetch ?? fetch)(url, { ...init, redirect: 'manual', credentials: 'omit', signal });
      const place = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null;
      if (!place) return { ok: response.ok, status: response.status, type: response.headers.get('content-type') ?? '', text: await readAnswer(response) };
      await response.body?.cancel();
      const next = new URL(place, url);
      if (!hostsIn(this.deps.panels.powersOf(run)).includes(next.hostname)) throw new Error(`${url.hostname} sends this on to ${next.hostname}, which the user has not allowed for this panel.`);
      this.check(run, next);
      // A key for one server is not for the next one.
      const headers = next.hostname === url.hostname ? init.headers : {};
      init = response.status === 307 || response.status === 308 ? { ...init, headers } : { method: init.method === 'HEAD' ? 'HEAD' : 'GET', headers };
      url = next;
    }
    throw new Error('The server sends this on too many times.');
  }
}
