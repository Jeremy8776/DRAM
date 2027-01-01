/**
 * Gets an agent from the public registry and puts it in a folder of DRAM's own.
 *
 * Invariants:
 * - Call this only after the user said yes to this agent.
 * - A download without a published checksum is never fetched, and one that does not match is deleted.
 * - Nothing is started. npm runs no scripts of the packages it gets.
 * - A version's folder exists only when it is complete: everything is put together beside it and then renamed.
 *
 * shortcut: no `uvx` agents (2 of 46 on 01/01/2027), because uv may build a package with its own scripts.
 * Add them when a user needs one.
 */
import { createHash } from 'crypto';
import { once } from 'events';
import { createWriteStream } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { finished } from 'stream/promises';
import { setTimeout as sleep } from 'timers/promises';
import type { AgentLaunch, AgentSourceInfo } from '../../../shared/types/agents.js';
import { findPackageProgram } from './acp-installed.js';
import { findProgram, killTree, startProgram } from './acp-process.js';
import type { AgentSource, RegistryAgent } from './acp-registry-format.js';

type Download = Extract<AgentSource, { kind: 'binary' }>;

const MAX_BYTES = 1024 ** 3;
const PROGRESS_MS = 250;
const IS_WINDOWS = process.platform === 'win32';

export interface InstallDeps {
  /** Where DRAM keeps the agents that it got. */
  programsFolder: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  onProgress(received: number, total: number | null): void;
  fetch?: typeof fetch;
}

const folderOf = (programsFolder: string, { id, version }: RegistryAgent) => path.join(programsFolder, id, version);
const packageName = (spec: string) => spec.replace(/(?!^)@.*$/, '');

/** The one source that DRAM can use by itself: a download that can be checked, or else npm. */
function pickSource({ sources }: RegistryAgent): AgentSource | null {
  return sources.find((source) => source.kind === 'binary' && source.sha256) ?? sources.find(({ kind }) => kind === 'npx') ?? null;
}

/** What to tell the user about getting this agent. Null when it has nothing for this computer. */
export function describeSource(agent: RegistryAgent, programsFolder: string): AgentSourceInfo | null {
  const source = pickSource(agent);
  const folder = folderOf(programsFolder, agent);
  if (source?.kind === 'binary') return { kind: 'download', from: source.archive, sha256: source.sha256!, folder };
  if (source) return { kind: 'npm', package: source.package, folder };
  const [first] = agent.sources;
  if (!first) return null;
  return first.kind === 'binary'
    ? { kind: 'self', why: 'The public list has no checksum for this download, so DRAM cannot check it and does not get it for you.', how: first.archive, args: first.args }
    : { kind: 'self', why: 'DRAM cannot install this kind of agent yet.', how: `uv tool install ${first.package}`, args: first.args };
}

/** The program of an agent that DRAM got earlier, in the version that is listed now. It only looks at files. */
export async function findDownloaded(agent: RegistryAgent, programsFolder: string): Promise<AgentLaunch | null> {
  const source = pickSource(agent);
  if (!source) return null;
  const program = await findInFolder(source, folderOf(programsFolder, agent));
  return program && { program, args: source.args, env: source.env };
}

async function findInFolder(source: AgentSource, folder: string): Promise<string | null> {
  if (source.kind !== 'binary') return findPackageProgram(path.join(folder, 'node_modules'), packageName(source.package), path.join(folder, 'node_modules', '.bin'));
  const program = await findProgram(path.join(folder, ...source.cmd.split(/[\\/]/)), {});
  if (!program) return null;
  // A link inside the archive must not lead out of it.
  const [realProgram, realFolder] = await Promise.all([fs.realpath(program), fs.realpath(folder)]);
  return realProgram.startsWith(realFolder + path.sep) ? program : null;
}

/** How large the download is, in bytes. Null when the server does not say. */
export async function downloadSize(agent: RegistryAgent, fetchFile: typeof fetch = fetch): Promise<number | null> {
  const source = pickSource(agent);
  if (source?.kind !== 'binary') return null;
  const response = await fetchFile(source.archive, { method: 'HEAD', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return response?.ok ? Number(response.headers.get('content-length')) || null : null;
}

// ---- Downloads -------------------------------------------------------------

async function download(source: Download, file: string, { signal, onProgress, fetch: fetchFile = fetch }: InstallDeps): Promise<void> {
  const response = await fetchFile(source.archive, { signal });
  if (!response.ok || !response.body) throw new Error(`The download was refused (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || null;
  const hash = createHash('sha256');
  const output = createWriteStream(file);
  // `finished` below reports it. Without a listener, a full disk would end DRAM.
  output.on('error', () => undefined);
  let received = 0;
  let shownAt = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.byteLength;
      if (received > MAX_BYTES) throw new Error('The download is too large to be right.');
      hash.update(chunk);
      if (!output.write(chunk)) await once(output, 'drain');
      if (Date.now() - shownAt < PROGRESS_MS) continue;
      shownAt = Date.now();
      onProgress(received, total);
    }
  } finally {
    output.end();
    await finished(output);
  }
  onProgress(received, total);
  if (hash.digest('hex') !== source.sha256) {
    throw new Error('The download does not match its published checksum, so DRAM deleted it. Nothing was installed.');
  }
}

const systemTool = (name: string) => (IS_WINDOWS ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', `${name}.exe`) : `/usr/bin/${name}`);

/** Windows and macOS have a `tar` that also reads zip files. Linux needs `unzip` for those. */
function unpackCommand(archive: string, folder: string): [string, string[]] {
  return process.platform === 'linux' && /\.zip$/i.test(archive)
    ? [systemTool('unzip'), ['-q', archive, '-d', folder]]
    : [systemTool('tar'), ['-xf', archive, '-C', folder]];
}

async function getDownload(source: Download, folder: string, deps: InstallDeps): Promise<void> {
  const name = path.posix.basename(new URL(source.archive).pathname);
  const ending = /\.(zip|tar\.gz|tgz|tar\.bz2|tbz2)$/i.exec(name)?.[0].toLowerCase();
  const program = path.join(folder, ...source.cmd.split(/[\\/]/));
  if (!ending) {
    // The download is the program itself.
    await fs.mkdir(path.dirname(program), { recursive: true });
    await download(source, program, deps);
  } else {
    const archive = `${folder}${ending}`;
    try {
      await download(source, archive, deps);
      await run('The download could not be unpacked', ...unpackCommand(archive, folder), folder, deps);
    } finally {
      await fs.rm(archive, { force: true, maxRetries: 5 });
    }
  }
  if (!IS_WINDOWS) await fs.chmod(program, 0o755).catch(() => undefined);
}

// ---- npm -------------------------------------------------------------------

async function getPackage(spec: string, folder: string, deps: InstallDeps): Promise<void> {
  const npm = await findProgram('npm', deps.env);
  if (!npm) throw new Error('This agent needs npm, which comes with Node.js. DRAM could not find it.');
  // Without it, npm looks for a project in the folders above.
  await fs.writeFile(path.join(folder, 'package.json'), '{ "private": true }\n');
  await run('npm could not get the agent', npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', spec], folder, deps);
}

/** Runs a helper to its end. Its last words explain a failure. */
async function run(failure: string, file: string, args: string[], folder: string, { env, signal }: InstallDeps): Promise<void> {
  signal.throwIfAborted();
  const child = startProgram(file, args, folder, env);
  const stop = () => killTree(child);
  signal.addEventListener('abort', stop, { once: true });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-2000); });
  child.stdout.resume();
  child.stdin.end();
  try {
    const [code] = await once(child, 'close');
    signal.throwIfAborted();
    if (code !== 0) throw new Error(`${failure}: ${errors.trim().split('\n').slice(0, 3).join(' ').slice(0, 300) || `code ${code}`}`);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

// ---- Both ------------------------------------------------------------------

/** Windows refuses to rename a folder while a virus scanner still reads the new files in it. */
async function rename(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      if (!IS_WINDOWS || tries === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await sleep(250);
    }
  }
}

export async function installAgent(agent: RegistryAgent, deps: InstallDeps): Promise<AgentLaunch> {
  const source = pickSource(agent);
  if (!source) throw new Error(`DRAM cannot install ${agent.name} by itself.`);
  const folder = folderOf(deps.programsFolder, agent);
  const draft = `${folder}.part`;
  const clean = () => fs.rm(draft, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try {
    await clean();
    await fs.mkdir(draft, { recursive: true });
    if (source.kind === 'binary') await getDownload(source, draft, deps);
    else await getPackage(source.package, draft, deps);
    if (!await findInFolder(source, draft)) throw new Error(`The program was not in what DRAM got for ${agent.name}.`);
    deps.signal.throwIfAborted();
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await rename(draft, folder);
  } catch (err) {
    await clean();
    throw deps.signal.aborted ? new Error('The download was stopped. Nothing was installed.') : err;
  }
  return { program: (await findInFolder(source, folder))!, args: source.args, env: source.env };
}

/** Deletes what DRAM got for an agent, or all of it except one version. */
export async function removeDownloads(programsFolder: string, offerId: string, keepVersion?: string): Promise<void> {
  const folder = path.join(programsFolder, offerId);
  const versions = await fs.readdir(folder).catch(() => [] as string[]);
  await Promise.all(versions.filter((name) => name !== keepVersion)
    .map((name) => fs.rm(path.join(folder, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
  if (!keepVersion) await fs.rm(folder, { recursive: true, force: true });
}
