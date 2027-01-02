/**
 * Registers the engines DRAM offers, selects the one the user last chose, and opens the saved chats.
 * Only add an engine here once its adapter works with DRAM's chat protocol.
 */
import { app, shell } from 'electron';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { ChatMessage } from '../../../shared/types/chat.js';
import { createBrief } from '../../brain/chat-brief.js';
import { Memory } from '../../brain/memory.js';
import { Rules } from '../../brain/rules.js';
import { Skills } from '../../brain/skills.js';
import { isSecretName } from '../../brain/tool-server-list.js';
import { ToolServerFile } from '../../brain/tool-server-file.js';
import { ToolTests } from '../../brain/tool-server-test.js';
import { AgentKeys } from '../../brain/agent-keys.js';
import type { PermissionQuestion } from './acp-permission.js';
import { createToolServers } from '../../brain/tool-servers.js';
import { TurnRecorder } from '../../checkpoints/turn-recorder.js';
import { ChatIndex, importChats } from '../../chats/chat-index.js';
import { ImageRoom } from '../../chats/image-room.js';
import { findWorkingFolder } from '../../chats/working-folder.js';
import { createCheckResults } from '../../checks/check-results.js';
import { readSavedChecks } from '../../checks/check-words.js';
import { DoneChecks } from '../../checks/done-check.js';
import { readPrints } from '../../checks/protected-files.js';
import { runCommand } from '../../checks/run-command.js';
import { withChecks } from '../../checks/turn-hooks.js';
import { Comparisons } from '../../compare/comparisons.js';
import { Handovers } from '../../handover/handover.js';
import { withReviewRules } from '../../handover/review-rules.js';
import { STILL_MAKING } from '../../ipc/chats.js';
import type { ChatDeps } from '../../ipc/chats.js';
import type { BrainDeps } from '../../ipc/brain.js';
import type { KeyDeps } from '../../ipc/keys.js';
import type { ToolDeps } from '../../ipc/tools.js';
import { setupConfigSync } from '../../state/config-sync.js';
import { requestUiPrompt } from '../../ui-prompt.js';
import { createTeamFile } from '../../teams/team-file.js';
import { Teams } from '../../teams/teams.js';
import { Worktrees } from '../../worktrees/worktrees.js';
import { getDramEngine, killGatewayProcessesOnPort } from '../core.js';
import { ACP_AGENTS, readAddedAgents } from './acp-agents.js';
import type { AcpAgent } from './acp-agents.js';
import { AcpBackend } from './acp-backend.js';
import { noteFrame } from './acp-translate.js';
import { findProgram } from './acp-process.js';
import { AgentLibrary } from './agent-library.js';
import { AgentMemory } from './agent-memory.js';
import { backendRegistry, capabilitiesOf, ENGINE_SETTING_KEY } from './backend-registry.js';
import { createChatFiles } from './chat-files.js';
import { engineAtLaunch, WAITS_KEY } from './first-engine.js';
import { createImageFiles } from './image-files.js';
import { createFolderApprovals, createFolderGuard } from './folder-check.js';
import { HttpRestBackend } from './http-rest-backend.js';
import { keepModelServers, ModelServerLibrary } from './model-server-library.js';
import { OpenClawBackend } from './openclaw-backend.js';
import { OpenClawManager } from './openclaw-manager.js';
import { createSavedSessions } from './saved-sessions.js';

/** What DRAM started before it asked the user. */
const ENGINE_BEFORE = 'openclaw';
/** Kept out of `settings.` and `gateway.`, because a change there rewrites an engine's config file. */
const ADDED_AGENTS_KEY = 'addedAgents';
/** The user's choice to have copies made, so that a turn can be undone. On until it is turned off. */
const KEEP_COPIES_KEY = 'interface.keepCopies';
/** The "Done when" check of each chat. */
const CHECKS_KEY = 'doneChecks';
/** Old copies are removed when DRAM has started and has time. */
const CLEAN_UP_AFTER_MS = 60_000;

/** The workspace from Settings, or a folder of DRAM's own. */
const getWorkingFolder = (stateManager): Promise<string> => findWorkingFolder(stateManager.get('settings.workspacePath'), { documents: () => app.getPath('documents'), home: os.homedir() });

/** The chat's own folder. A chat without one gets the workspace, and keeps it from then on. */
async function getChatFolder(index: ChatIndex, chatId: string, stateManager): Promise<string> {
  const chat = index.get(chatId);
  if (chat?.folder) {
    const stat = await fs.stat(chat.folder).catch(() => null);
    if (!stat?.isDirectory()) throw new Error("This chat's folder is gone. Put it back, or clear the chat and choose another folder.");
    return chat.folder;
  }
  const folder = await getWorkingFolder(stateManager);
  index.change(chatId, { folder });
  return folder;
}

/** Where an agent's program starts. Nothing but DRAM writes here, so it holds no files to run. */
async function getStartFolder(agentId: string): Promise<string> {
  const folder = path.join(app.getPath('userData'), 'agents', agentId);
  await fs.mkdir(folder, { recursive: true });
  return folder;
}

/** Asks for a secret that one of the user's files names, and keeps it. Null when there is none to use. */
async function askSecret(stateManager, windowManager, name: string, title: string, { sessionKey, signal }: { sessionKey?: string; signal?: AbortSignal } = {}): Promise<string | null> {
  const { secureStorage } = stateManager;
  if (!secureStorage.isEncryptionAvailable()) return null;
  const answer = await requestUiPrompt(windowManager, {
    kind: 'secret',
    sessionKey,
    title,
    message: `Type the value of ${name}. DRAM keeps it encrypted on this computer. An agent gets it only with a tool server that needs it, or after you gave the key to that agent.`,
    confirmText: 'Save'
  }, signal).catch(() => null);
  const value = typeof answer?.value === 'string' && !answer.cancelled ? answer.value.trim() : '';
  return value && await secureStorage.setSecret(name, value) ? value : null;
}

export function registerBackends(stateManager, windowManager, debugLog): { chats: ChatDeps; library: AgentLibrary; modelServers: ModelServerLibrary; turnRecorder: TurnRecorder; doneChecks: DoneChecks; tools: ToolDeps; brain: BrainDeps; keys: KeyDeps; handovers: Handovers; comparisons: Comparisons; teams: Teams; worktrees: Worktrees } {
  const chatFolder = path.join(app.getPath('userData'), 'chats');
  const index = new ChatIndex(path.join(chatFolder, 'index.json'));
  backendRegistry.registerEngine(new OpenClawBackend(
    getDramEngine(windowManager, debugLog),
    debugLog,
    { onFirstStart: (modules) => setupConfigSync(stateManager, modules), killOnPort: killGatewayProcessesOnPort, install: new OpenClawManager(debugLog) }
  ));

  // Copied before config sync adds the API keys saved in DRAM, so an agent gets only what the
  // user's own environment holds.
  const env = { ...process.env };
  const worktrees = new Worktrees({
    place: path.join(app.getPath('userData'), 'worktrees'),
    root: path.join(os.homedir(), '.dram', 'copies'),
    data: app.getPath('userData'),
    home: os.homedir(),
    env,
    index,
    debugLog
  });
  const moving: ChatDeps['moving'] = new Set();
  const getFolder = (chatId: string) => getChatFolder(index, chatId, stateManager);
  const folderGuard = createFolderGuard(createFolderApprovals(stateManager, (file) => worktrees.originOf(file)));
  const toolFile = path.join(os.homedir(), '.dram', 'mcp.json');
  const toolServers = createToolServers({
    file: toolFile,
    stateManager,
    findProgram: (command) => findProgram(command, env),
    secrets: {
      get: (name) => stateManager.secureStorage.getSecret(name),
      ask: (name, serverName, chatId, signal) => askSecret(stateManager, windowManager, name, `Secret for "${serverName}"`, { sessionKey: chatId ?? undefined, signal })
    }
  });
  const rules = new Rules(path.join(os.homedir(), '.dram', 'AGENTS.md'));
  const skills = new Skills({
    places: [{ id: 'dram', folder: path.join(os.homedir(), '.dram', 'skills') }, { id: 'agents', folder: path.join(os.homedir(), '.agents', 'skills') }],
    settings: stateManager
  });
  const memory = new Memory(path.join(os.homedir(), '.dram', 'MEMORY.md'), stateManager);
  const brief = createBrief({ rules, skills, memory });
  const turnRecorder = new TurnRecorder({
    place: path.join(app.getPath('userData'), 'turn-copies'),
    data: app.getPath('userData'),
    home: os.homedir(),
    env,
    getFolder,
    isOn: () => stateManager.get(KEEP_COPIES_KEY) !== false,
    send: (news) => windowManager.sendToRenderer('changes:turn', news),
    tellCopying: (news) => windowManager.sendToRenderer('changes:copying', news),
    debugLog
  });
  turnRecorder.recover();
  const doneChecks = new DoneChecks({
    saved: { get: () => readSavedChecks(stateManager.get(CHECKS_KEY)), set: (all) => stateManager.set(CHECKS_KEY, all) },
    results: createCheckResults(path.join(app.getPath('userData'), 'check-results.json'), debugLog),
    getFolder,
    // Without the API keys that are saved in DRAM, as for an agent.
    run: (command, folder, signal, options) => runCommand(command, folder, signal, env, options),
    readPrints,
    send: (message) => windowManager.sendToRenderer('checks:message', message),
    tell: (news) => {
      windowManager.sendToRenderer('checks:changed', news);
      teams.noteCheck(news.chatId, news.result?.phase, news.result?.why);
    },
    debugLog
  });
  const teams = new Teams({
    index,
    registry: backendRegistry,
    worktrees,
    checks: doneChecks,
    getDefaultFolder: () => getWorkingFolder(stateManager),
    file: createTeamFile(path.join(app.getPath('userData'), 'teams.json'), debugLog),
    send: (message) => windowManager.sendToRenderer('teams:message', message),
    tell: (news) => windowManager.sendToRenderer('teams:changed', news),
    debugLog
  });
  index.on('removed', ({ id, folder, worktree }) => {
    teams.forgetChat(id);
    doneChecks.forget(id).catch((err) => debugLog('[Checks] Could not forget a check:', err.message));
    if (folder) turnRecorder.forgetChat(folder, id).catch((err) => debugLog('[Copies] Could not forget a chat:', err.message));
    if (worktree) void worktrees.letGo(worktree.id);
  });
  void worktrees.dropUnfinished();
  setTimeout(() => {
    void turnRecorder.cleanUp();
    void worktrees.cleanUp();
  }, CLEAN_UP_AFTER_MS).unref();
  const ask = async (question: PermissionQuestion, signal?: AbortSignal): Promise<string | null> => {
    const answer = await requestUiPrompt(windowManager, { ...question, kind: 'choice' }, signal);
    return typeof answer.value === 'string' && !answer.cancelled ? answer.value : null;
  };
  const { secureStorage } = stateManager;
  const secretNames = () => secureStorage.secretNames().filter(isSecretName);
  const keyEngines = (isTaker: boolean) => backendRegistry.getRegisteredEngines().filter((engine) => capabilitiesOf(engine).takesKeys === isTaker).map((engine) => ({ id: engine.id, name: engine.name, isRunning: engine.isConnected() }));
  const agentKeys = new AgentKeys({ stateManager, secrets: { get: (name) => secureStorage.getSecret(name), names: secretNames }, engines: () => keyEngines(true), ask });
  const createEngine = (agent: AcpAgent) => new AcpBackend(agent, {
    send: (channel, data) => {
      windowManager.sendToRenderer(channel, data, agent.id);
      teams.hear(data);
    },
    askUser: withReviewRules((question, signal) => {
      doneChecks.noteQuestion(question.sessionKey);
      return ask(question, signal);
    }, {
      isReview: (chatId) => index.get(chatId)?.from?.kind === 'review',
      tell: (chatId, text) => windowManager.sendToRenderer('socket:data', noteFrame(chatId, text), agent.id)
    }),
    getStartFolder: () => getStartFolder(agent.id),
    folderGuard,
    toolServers,
    brief,
    getWorkingFolder: getFolder,
    nameChat: (chatId, title) => index.nameByEngine(chatId, agent.id, title),
    savedSessions: createSavedSessions(stateManager, agent.id),
    memory: new AgentMemory(path.join(app.getPath('userData'), 'agent-memory', `${agent.id}.json`), debugLog),
    turnRecorder: teams.watch(worktrees.watch(withChecks(turnRecorder, doneChecks))),
    env,
    takeKeys: () => agentKeys.take(agent.id),
    hideKeys: (text) => agentKeys.hide(text),
    version: app.getVersion(),
    debugLog
  });
  const getAddedAgents = () => readAddedAgents(stateManager.get(ADDED_AGENTS_KEY));
  for (const agent of [...ACP_AGENTS, ...getAddedAgents()]) backendRegistry.registerEngine(createEngine(agent));
  const library = new AgentLibrary({
    engines: backendRegistry,
    createEngine,
    beforeRemove: (engineId) => agentKeys.forgetAgent(engineId),
    saved: { get: getAddedAgents, set: (agents) => stateManager.set(ADDED_AGENTS_KEY, agents) },
    programsFolder: path.join(app.getPath('userData'), 'agent-programs'),
    cacheFile: path.join(app.getPath('userData'), 'agent-registry.json'),
    getStartFolder,
    onProgress: (progress) => windowManager.sendToRenderer('agents:progress', progress),
    env,
    version: app.getVersion(),
    debugLog
  });

  const modelServers = new ModelServerLibrary({
    engines: backendRegistry,
    createEngine: (server) => new HttpRestBackend(server, {
      send: (channel, data) => windowManager.sendToRenderer(channel, data, server.id),
      chats: createChatFiles(path.join(chatFolder, server.id)),
      images: createImageFiles(path.join(chatFolder, server.id, 'images')),
      brief,
      debugLog
    }),
    ...keepModelServers(stateManager),
    debugLog
  });
  modelServers.register();

  if (stateManager.isNew) void stateManager.set(WAITS_KEY, true);
  const engineId = engineAtLaunch({
    saved: stateManager.get(ENGINE_SETTING_KEY),
    hasEngine: (id) => backendRegistry.hasEngine(id),
    isNewUser: stateManager.isNew || stateManager.get(WAITS_KEY) === true,
    before: ENGINE_BEFORE
  });
  if (engineId) backendRegistry.selectEngine(engineId);
  debugLog(`[Backends] Active engine: ${engineId ?? 'none, because the user has not chosen one'}`);

  if (index.isNew) importChats(index, stateManager.get('agentSessions') || {}, engineId);
  if (index.problem) debugLog(`[Backends] ${index.problem}`);
  backendRegistry.useChats({
    engineOf: (chatId) => index.get(chatId)?.engineId ?? null,
    enginesInUse: () => index.tabs.open.flatMap((id) => index.get(id)?.engineId ?? []),
    settle: (chatId, id) => { if (index.get(chatId)?.engineId === null) index.change(chatId, { engineId: id }); },
    // It must never go to the project in place of the copy.
    whyWait: (chatId) => (moving.has(chatId) ? STILL_MAKING : null)
  });
  const chats = {
    index,
    messages: createChatFiles<ChatMessage>(path.join(chatFolder, 'messages')),
    images: createImageFiles(path.join(chatFolder, 'messages', 'images')),
    imageRoom: new ImageRoom(chatFolder),
    registry: backendRegistry,
    getDefaultFolder: () => getWorkingFolder(stateManager),
    worktrees,
    moving
  };
  const handovers = new Handovers({ ...chats, recorder: turnRecorder, checks: doneChecks, hide: (text) => agentKeys.hide(toolServers.hide(text)) });
  const comparisons = new Comparisons({ ...chats, worktrees, checks: doneChecks });
  const secrets = {
    names: secretNames,
    canKeep: () => secureStorage.isEncryptionAvailable(),
    set: (name: string, value: string) => secureStorage.setSecret(name, value),
    replace: async (name: string) => await askSecret(stateManager, windowManager, name, `Secret ${name}`) !== null,
    forget: (name: string) => secureStorage.deleteSecret(name)
  };
  const tools: ToolDeps = {
    open: (file) => shell.openPath(file),
    servers: toolServers,
    list: new ToolServerFile({ file: toolFile, askAgain: (name) => toolServers.askAgain(name), secrets }),
    tests: new ToolTests(toolServers, ask, { version: app.getVersion(), env, folder: os.homedir(), hide: (text) => toolServers.hide(text), debugLog }),
    canKeepSecrets: secrets.canKeep
  };
  const keys: KeyDeps = {
    secrets,
    servers: toolServers,
    agentKeys,
    agents: () => keyEngines(true).map(({ id, name }) => ({ id, name })),
    others: () => keyEngines(false).map(({ name }) => name),
    restart: (engineId) => backendRegistry.restartEngine(engineId)
  };
  const brain: BrainDeps = {
    rules,
    skills,
    memory,
    without: (part) => backendRegistry.getRegisteredEngines().filter((engine) => capabilitiesOf(engine)[part] !== 'shared').map(({ name }) => name),
    open: (file) => shell.openPath(file)
  };
  return { chats, library, modelServers, tools, keys, brain, turnRecorder, doneChecks, handovers, comparisons, teams, worktrees };
}
