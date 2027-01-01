/**
 * Turns the public ACP registry's file into agents DRAM can offer. Pure: no network and no disk.
 *
 * Invariants:
 * - Every value comes from outside. What ends up in a command is checked strictly and refused when
 *   in doubt. What is only shown to the user is cleaned instead.
 * - One bad entry is skipped with a reason. It never hides the others.
 *
 * Format: https://github.com/agentclientprotocol/registry/blob/main/FORMAT.md
 */
interface Launch {
  args: string[];
  env: Record<string, string>;
}

/** One way to get and run an agent on this computer. */
export type AgentSource =
  | Launch & { kind: 'npx' | 'uvx'; package: string }
  /** `cmd` is a path inside the unpacked archive. A null `sha256` means that the download cannot be checked. */
  | Launch & { kind: 'binary'; archive: string; sha256: string | null; cmd: string };

/** An agent the registry lists. It is not an engine: see `acp-agents.ts` for those. */
export interface RegistryAgent {
  id: string;
  name: string;
  version: string;
  description: string;
  authors: string[];
  license: string;
  licenseUrl: string | null;
  website: string | null;
  repository: string | null;
  icon: string | null;
  /** Empty when the agent has nothing for this computer. */
  sources: AgentSource[];
}

export interface SkippedEntry {
  entry: string;
  reason: string;
}

const AGENT_ID = /^[a-z][a-z0-9-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
/** Names only. npx and uvx also accept folders, git addresses and options, which must not pass. */
const PACKAGE = {
  npx: /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[0-9A-Za-z][0-9A-Za-z.+-]*)?$/,
  uvx: /^[A-Za-z0-9][A-Za-z0-9._-]*((==|@)[0-9A-Za-z][0-9A-Za-z.+!-]*)?$/
};
const SHA256 = /^[a-f0-9]{64}$/i;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Variables that change which code runs, or where packages come from. No agent option needs them. */
const UNSAFE_ENV = /^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|(NODE|NPM|UV|PIP|LD|DYLD)_.*|PYTHON.*)$/i;
const CONTROL = /\p{Cc}/u;
/** Also covers invisible characters that can reorder or hide text. */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;
const MAX_ARGS = 50;

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function shownText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(HIDDEN, ' ').trim().slice(0, max) : '';
}

/** The address, or null when it is not a plain https one. */
function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
}

/** Throws when an argument or variable is not one DRAM would pass on. */
function readLaunch({ args = [], env = {} }: Record<string, any>): Launch {
  if (!Array.isArray(args) || args.length > MAX_ARGS || args.some((arg) => typeof arg !== 'string' || CONTROL.test(arg))) {
    throw new Error('its arguments are not plain text');
  }
  if (!isObject(env)) throw new Error('its environment variables are not a list of names and values');
  for (const [name, value] of Object.entries(env)) {
    if (!ENV_NAME.test(name) || typeof value !== 'string' || CONTROL.test(value)) throw new Error('it has an invalid environment variable');
    if (UNSAFE_ENV.test(name)) throw new Error(`it sets ${name}, which can change what runs`);
  }
  return { args: [...args], env: { ...env } };
}

function readPackage(kind: 'npx' | 'uvx', value: unknown): AgentSource {
  if (!isObject(value) || typeof value.package !== 'string' || !PACKAGE[kind].test(value.package)) {
    throw new Error(`its ${kind} package is not a plain package name`);
  }
  return { kind, package: value.package, ...readLaunch(value) };
}

/** Publishers write both `/` and `\`. Anything that could leave the archive's folder is refused. */
function isInsideArchive(cmd: unknown): cmd is string {
  if (typeof cmd !== 'string' || CONTROL.test(cmd) || cmd.includes(':') || /^[\\/]/.test(cmd)) return false;
  const parts = cmd.split(/[\\/]/);
  return !parts.includes('..') && /^[\w+-][\w.+-]*$/.test(parts[parts.length - 1]);
}

function readBinary(value: unknown): AgentSource {
  if (!isObject(value)) throw new Error('its download is not described');
  const archive = httpsUrl(value.archive);
  if (!archive) throw new Error('its download is not a plain https address');
  if (!isInsideArchive(value.cmd)) throw new Error('its program is not a file inside the download');
  if (value.sha256 !== undefined && !(typeof value.sha256 === 'string' && SHA256.test(value.sha256))) {
    throw new Error('its checksum is not a SHA-256');
  }
  return { kind: 'binary', archive, sha256: value.sha256?.toLowerCase() ?? null, cmd: value.cmd, ...readLaunch(value) };
}

/** What the agent offers for `platform`. Throws only when it offers something and none of it is usable. */
function readSources(distribution: unknown, platform: string): AgentSource[] {
  if (!isObject(distribution)) throw new Error('it does not say how to get it');
  const { npx, uvx, binary } = distribution;
  if (!npx && !uvx && !binary) throw new Error('it can only be installed in a way DRAM does not know');
  if (binary && !isObject(binary)) throw new Error('its downloads are not a list of platforms');

  const readers: Array<() => AgentSource> = [];
  if (binary?.[platform]) readers.push(() => readBinary(binary[platform]));
  if (npx) readers.push(() => readPackage('npx', npx));
  if (uvx) readers.push(() => readPackage('uvx', uvx));

  const sources: AgentSource[] = [];
  let problem: unknown;
  for (const read of readers) {
    try {
      sources.push(read());
    } catch (err) {
      problem = err;
    }
  }
  if (!sources.length && problem) throw problem;
  return sources;
}

function readAgent(entry: Record<string, any>, platform: string): RegistryAgent {
  const name = shownText(entry.name, 80);
  const description = shownText(entry.description, 500);
  if (!name || !description) throw new Error('it has no name or description');
  if (typeof entry.version !== 'string' || !VERSION.test(entry.version)) throw new Error('its version is not a release number');
  return {
    id: entry.id,
    name,
    version: entry.version,
    description,
    authors: (Array.isArray(entry.authors) ? entry.authors : []).map((author) => shownText(author, 80)).filter(Boolean).slice(0, 20),
    license: shownText(entry.license, 80),
    licenseUrl: httpsUrl(entry.license_url),
    website: httpsUrl(entry.website),
    repository: httpsUrl(entry.repository),
    icon: httpsUrl(entry.icon),
    sources: readSources(entry.distribution, platform)
  };
}

/**
 * This computer's name in the registry.
 * shortcut: always the standard Linux build, never `-musl`. Upgrade if DRAM ships for a musl system.
 */
export function registryPlatform(platform: string = process.platform, arch: string = process.arch): string {
  const system = { win32: 'windows' }[platform] ?? platform;
  return `${system}-${{ x64: 'x86_64', arm64: 'aarch64' }[arch] ?? arch}`;
}

/** Throws when the file as a whole is not a registry DRAM can read. */
export function parseRegistry(text: string, platform = registryPlatform()): { agents: RegistryAgent[]; skipped: SkippedEntry[] } {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('The agent registry is not valid JSON.');
  }
  if (!isObject(file) || !Array.isArray(file.agents)) throw new Error('The agent registry has no list of agents.');
  if (!/^1\./.test(String(file.version))) throw new Error('The agent registry uses a newer format. Update DRAM to read it.');

  const agents = new Map<string, RegistryAgent>();
  const skipped: SkippedEntry[] = [];
  file.agents.forEach((entry: unknown, index: number) => {
    const id = isObject(entry) && typeof entry.id === 'string' && AGENT_ID.test(entry.id) ? entry.id : null;
    try {
      if (!id) throw new Error('it has no valid id');
      if (agents.has(id)) throw new Error('another entry already uses its id');
      agents.set(id, readAgent(entry as Record<string, any>, platform));
    } catch (err) {
      skipped.push({ entry: id ?? `entry ${index + 1}`, reason: (err as Error).message });
    }
  });
  if (!agents.size) throw new Error('The agent registry lists no agent that DRAM can read.');
  return { agents: [...agents.values()], skipped };
}
