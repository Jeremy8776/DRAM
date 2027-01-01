/**
 * Tells whether an agent from the registry is already on this computer. It only looks at files and
 * never starts anything.
 *
 * The registry names a package or a download, not the command a user ends up with:
 * - npm: the installed package itself names its command, so a match is certain.
 * - Everything else: a program on the PATH with the expected name. Another product can have the same
 *   name, so show the user the full path before running it.
 *
 * shortcut: npm's own global folder only. Packages installed globally with pnpm, bun, yarn or volta
 * live elsewhere and show as not installed. Add their folders when a user needs one.
 */
import fs from 'fs/promises';
import path from 'path';
import { findProgram, pathFolders } from './acp-process.js';
import type { AgentSource, RegistryAgent } from './acp-registry-format.js';

export interface InstalledAgent {
  /** Full path of the program. */
  program: string;
  /** What the registry says to pass to it. */
  args: string[];
  env: Record<string, string>;
  /** `package` is certain. `name` only means that a program with that name exists. */
  match: 'package' | 'name';
}

const PLAIN_NAME = /^[\w+-][\w.+-]*$/;

/** The command npx would run for a package, by npx's own rules. */
function commandOf(manifest: any, packageName: string): string | null {
  const ownName = packageName.split('/').pop();
  const bin = typeof manifest?.bin === 'string' ? { [ownName]: manifest.bin } : manifest?.bin;
  if (!bin || typeof bin !== 'object') return null;
  const names = Object.keys(bin);
  const name = new Set(Object.values(bin)).size === 1 ? names[0] : names.find((each) => each === ownName);
  return name && PLAIN_NAME.test(name) ? name : null;
}

/** The program of an npm package. `commands` is the folder where npm put the command for it. */
export async function findPackageProgram(modules: string, packageName: string, commands: string): Promise<string | null> {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(modules, packageName, 'package.json'), 'utf8'));
    const command = commandOf(manifest, packageName);
    // Looked up in this folder only, so that the program is the one this package installed.
    return command && await findProgram(command, { PATH: commands });
  } catch {
    // Not installed here, or its package.json cannot be read.
    return null;
  }
}

async function findNpmProgram(packageName: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  for (const folder of pathFolders(env)) {
    // npm puts commands beside `node_modules` on Windows, and in `bin` beside `lib` elsewhere.
    const modules = process.platform === 'win32' ? path.join(folder, 'node_modules') : path.join(folder, '..', 'lib', 'node_modules');
    const program = await findPackageProgram(modules, packageName, folder);
    if (program) return program;
  }
  return null;
}

async function findSource(source: AgentSource, env: NodeJS.ProcessEnv): Promise<InstalledAgent | null> {
  const { args, env: agentEnv } = source;
  if (source.kind === 'npx') {
    const program = await findNpmProgram(source.package.replace(/(?!^)@.*$/, ''), env);
    return program && { program, args, env: agentEnv, match: 'package' };
  }
  const name = source.kind === 'binary'
    ? source.cmd.split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|com)$/i, '')
    : source.package.replace(/(==|@).*$/, '');
  const program = await findProgram(name, env);
  return program && { program, args, env: agentEnv, match: 'name' };
}

/** The installed program, or null. A certain match wins over a matching name. */
export async function findInstalled(agent: RegistryAgent, env: NodeJS.ProcessEnv): Promise<InstalledAgent | null> {
  const found = (await Promise.all(agent.sources.map((source) => findSource(source, env)))).filter(Boolean);
  return found.find(({ match }) => match === 'package') ?? found[0] ?? null;
}
