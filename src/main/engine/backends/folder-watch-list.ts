/**
 * Files in a project that can run a program, or let an agent do more without asking, as soon as an agent
 * opens the project. Data only: `folder-check.ts` does the work.
 *
 * Adding one is adding a line. A path may be a folder, which stands for every file in it. Left out on
 * purpose: `AGENTS.md` and other plain instructions. They run nothing by themselves, nearly every project
 * has them, and a question that always comes is a question that nobody reads.
 */
export interface WatchedPath {
  path: string;
  /** What the file can do, in words for the user. */
  why: string;
}

const SETTINGS = 'Agent settings. They can hold commands that run by themselves, or switch approvals off.';
const HOOKS = 'Commands that an agent runs by itself.';
const PLUGINS = 'Code that an agent loads when it starts.';
const TOOLS = 'A list of tool servers. An agent can start each one as a program.';
const GIT_HOOKS = 'Programs that git runs by itself, for example at a commit.';

export const WATCHED_PATHS: WatchedPath[] = [
  { path: '.claude/settings.json', why: SETTINGS },
  { path: '.claude/settings.local.json', why: SETTINGS },
  { path: '.claude/hooks', why: HOOKS },
  { path: '.codex/config.toml', why: SETTINGS },
  { path: '.codex/hooks.json', why: HOOKS },
  { path: '.cursor/hooks.json', why: HOOKS },
  { path: '.cursor/mcp.json', why: TOOLS },
  { path: '.cursor/rules', why: 'Rules that an agent may follow in every chat. They can tell it to run something.' },
  { path: '.gemini/settings.json', why: SETTINGS },
  { path: '.gemini/hooks', why: HOOKS },
  { path: '.hermes/plugins', why: PLUGINS },
  { path: '.qwen/settings.json', why: SETTINGS },
  { path: 'opencode.json', why: SETTINGS },
  { path: 'opencode.jsonc', why: SETTINGS },
  { path: '.opencode/opencode.json', why: SETTINGS },
  { path: '.opencode/plugin', why: PLUGINS },
  { path: '.opencode/plugins', why: PLUGINS },
  { path: '.mcp.json', why: TOOLS },
  { path: '.github/mcp.json', why: TOOLS },
  { path: '.github/hooks', why: HOOKS },
  { path: '.github/setup.js', why: 'A script that known attacks plant here. Projects seldom need it.' },
  { path: '.vscode/mcp.json', why: TOOLS },
  { path: '.vscode/tasks.json', why: 'Editor tasks. They can run a command when the folder opens.' },
  { path: '.husky', why: GIT_HOOKS },
  { path: '.githooks', why: GIT_HOOKS }
];

export const WATCHED_GIT = {
  hooks: GIT_HOOKS,
  config: 'Git settings that DRAM does not know to be harmless. Some make git run a program.'
};

/**
 * Git settings that run nothing. Anything else is shown, so a setting that is missing here costs one
 * question, not a hole.
 */
export const HARMLESS_GIT_SETTINGS = new RegExp(`^(${[
  'core\\.(repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|autocrlf|safecrlf|eol|precomposeunicode|longpaths|protectntfs|protecthfs|quotepath)',
  'user\\.(name|email|signingkey)',
  'init\\.defaultbranch',
  '(commit|tag)\\.gpgsign',
  'branch\\..*',
  '(pull|push|fetch|color|rerere)\\.[a-z]+',
  'remote\\..*\\.(url|pushurl|fetch|push|tagopt|prune|mirror|promisor|partialclonefilter|gh-resolved)',
  'submodule\\.(.*\\.)?(url|active|branch|recurse)',
  'lfs\\.(repositoryformatversion|.*\\.(access|locksverify))',
  'extensions\\.[a-z]+'
].join('|')})$`, 'i');
