/**
 * Tells whether an agent from the registry is already on this computer. It only looks at files and
 * never starts anything.
 *
 * The registry names a package or a download, not the command a user ends up with:
 * - npm, pnpm and bun: the installed package itself names its command, so a match is certain.
 * - Everything else: a program on the PATH with the expected name. Another product can have the same
 *   name, so show the user the full path before running it.
 *
 * shortcut: the folders of pnpm 11 and bun come from their public docs, and not from a real install. A wrong one finds
 * nothing. Packages installed globally with yarn or volta show as not installed, because their docs do not say where
 * those are. Add them once they are checked on a real install.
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
/** The end of a download's program name that says what computer it is for, such as `-windows-x64-baseline`. */
const PLATFORM = /[-_](windows|win32|win|darwin|macos|linux)[-_](x64|x86_64|amd64|arm64|aarch64)([-_](baseline|musl))?$/i;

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

/** pnpm 11 puts each install in a folder of its own, with a name made from what is in it. The 11 is its layout. */
async function pnpmGroups(folder: string): Promise<string[]> {
  const root = path.join(folder, '..', 'global', 'v11');
  const names = path.basename(folder) === 'bin' ? await fs.readdir(root).catch(() => []) : [];
  return names.map((name) => path.join(root, name, 'node_modules'));
}

/** Where the packages can be whose commands are in this folder of the PATH. */
const modulesOf = async (folder: string): Promise<string[]> => [
  // npm puts commands beside `node_modules` on Windows, and in `bin` beside `lib` elsewhere.
  process.platform === 'win32' ? path.join(folder, 'node_modules') : path.join(folder, '..', 'lib', 'node_modules'),
  // pnpm 10 puts commands in its home folder. The 5 is the version of its layout, not of pnpm.
  path.join(folder, 'global', '5', 'node_modules'),
  // bun has `~/.bun/bin` and `~/.bun/install/global`.
  path.join(folder, '..', 'install', 'global', 'node_modules'),
  ...await pnpmGroups(folder)
];

async function findNpmProgram(packageName: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  for (const folder of pathFolders(env)) {
    for (const modules of await modulesOf(folder)) {
      const program = await findPackageProgram(modules, packageName, folder);
      if (program) return program;
    }
  }
  return null;
}

/**
 * What the program of a download can be called once it is installed. People drop the platform from the name,
 * so the short name counts too, but only when it is part of the agent's own id: `cli` could be anything.
 */
export function namesOf(cmd: string, agentId: string): string[] {
  const name = cmd.split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|com)$/i, '');
  const short = name.replace(PLATFORM, '');
  return short !== name && short.length > 2 && agentId.toLowerCase().includes(short.toLowerCase()) ? [name, short] : [name];
}

async function findSource(source: AgentSource, agentId: string, env: NodeJS.ProcessEnv): Promise<InstalledAgent | null> {
  const { args, env: agentEnv } = source;
  if (source.kind === 'npx') {
    const program = await findNpmProgram(source.package.replace(/(?!^)@.*$/, ''), env);
    return program && { program, args, env: agentEnv, match: 'package' };
  }
  const names = source.kind === 'binary' ? namesOf(source.cmd, agentId) : [source.package.replace(/(==|@).*$/, '')];
  for (const name of names) {
    const program = await findProgram(name, env);
    if (program) return { program, args, env: agentEnv, match: 'name' };
  }
  return null;
}

/** The installed program, or null. A certain match wins over a matching name. */
export async function findInstalled(agent: RegistryAgent, env: NodeJS.ProcessEnv): Promise<InstalledAgent | null> {
  const found = (await Promise.all(agent.sources.map((source) => findSource(source, agent.id, env)))).filter(Boolean);
  return found.find(({ match }) => match === 'package') ?? found[0] ?? null;
}
