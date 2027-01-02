import type { KeyOverview } from './keys.js';
import type { PlannedTask, StartedTeam, Team, TeamMessage, TeamRequest } from './teams.js';
import type { AgentLaunch, AgentReport, AgentsView, AgentTarget, InstallProgress } from './agents.js';
import type { ChangesOverview, CopyNews, FileLines, TurnChanges, TurnNews, UndoResult } from './changes.js';
import type { ChatCheck, CheckMessage, DoneCheck } from './checks.js';
import type { AgentChatList, ChatEngine, ChatMatch, ChatMessage, ChatNews, ChatRecord, StartedComparison } from './chat.js';
import type { Brief, ChatTree, HandoverKind, HandoverOptions } from './handover.js';
import type { Dict, JsonValue } from './common.js';
import type { ModelServerForm, ModelServerList, ModelServerLook } from './model-servers.js';
import type { SocketStatus } from './socket.js';
import type { OwnCommandOverview } from './own-commands.js';
import type { OpenedPanel, PanelAsk, PanelKey, PanelOverview } from './panels.js';
import type { ThemeOverview } from './themes.js';
import type { MemoryOverview, ProposalState, RulesOverview, SkillOverview } from './brain.js';
import type { ToolOverview, ToolServerForm } from './tools.js';
import type { WorktreeSummary, WorktreeWork } from './worktrees.js';
import type { Yours, YoursName } from './yours.js';

export type Unsubscribe = () => void;

export interface PathApi {
  join(...parts: string[]): string;
  basename(p: string, ext?: string): string;
  dirname(p: string): string;
  extname(p: string): string;
  normalize(p: string): string;
  isAbsolute(p: string): boolean;
}

export interface SocketApi {
  connect(url?: string, token?: string, sessionKey?: string): void;
  send(payload: Dict): void;
  onStatus(callback: (status: SocketStatus, engineId?: string) => void): Unsubscribe;
  onData(callback: (data: string) => void): Unsubscribe;
}

export interface AgentsApi {
  list(): Promise<AgentsView>;
  /** What a test would start. It starts nothing. */
  resolve(target: AgentTarget): Promise<AgentLaunch>;
  /** Starts the agent, reads what it says about itself, and stops it. Sends no prompt. */
  test(target: AgentTarget): Promise<AgentReport>;
  /** Lets an added agent sign the user in, in one of the ways from its report. Most agents open a page in the browser. */
  signIn(engineId: string, wayId: string): Promise<AgentReport>;
  /** Adds the agent that was just tested. */
  add(): Promise<string>;
  downloadSize(offerId: string): Promise<number | null>;
  install(offerId: string): Promise<void>;
  /** Stops the test, the sign-in or the download that is running. */
  stop(): Promise<void>;
  remove(engineId: string): Promise<void>;
  onProgress(callback: (progress: InstallProgress) => void): Unsubscribe;
}

export interface ChatsApi {
  list(): Promise<{
    chats: ChatRecord[];
    open: string[];
    active: string | null;
    engines: ChatEngine[];
    defaultEngineId: string | null;
    defaultFolder: string;
    problem: string | null;
  }>;
  create(id: string, title: string): Promise<ChatRecord>;
  rename(id: string, title: string): Promise<ChatRecord>;
  place(id: string, place: { engineId?: string; folder?: string }): Promise<ChatRecord>;
  /** Why this chat cannot have a separate copy of its project, or null. */
  whyNoWorktree(id: string): Promise<string | null>;
  /** Moves the chat to a new separate copy of its project. To leave it, place the chat in another folder. */
  makeWorktree(id: string): Promise<ChatRecord>;
  setTabs(open: string[], active: string): Promise<void>;
  remove(id: string): Promise<void>;
  getMessages(id: string): Promise<ChatMessage[]>;
  saveMessages(id: string, messages: ChatMessage[]): Promise<void>;
  /** Keeps an image of this chat, and returns its name for `imageFiles`. */
  keepImage(id: string, dataUrl: string): Promise<string>;
  /** A saved image as a data URL. */
  readImage(id: string, name: string): Promise<string>;
  /** How much room the images of all chats take, in bytes. */
  imageRoom(): Promise<number>;
  /** Deletes the images of all chats, and not the chats. */
  deleteImages(): Promise<void>;
  /** The saved chats that have every one of these words. */
  search(question: string): Promise<ChatMatch[]>;
  onChanged(callback: (chat: ChatRecord) => void): Unsubscribe;
  /** The chats that the agent of this chat keeps itself, in the folder of this chat. */
  listFromAgent(id: string): Promise<AgentChatList & { agentName: string; folder: string }>;
  /** Takes one of the last list into DRAM. `id` is its new name here. */
  openFromAgent(ownId: string): Promise<{ id: string; tellsHistory: boolean }>;
  /** Keeps whether something finished in this chat that the user has not seen. */
  setUnseen(id: string, isUnseen: boolean): Promise<void>;
  /** Shows a notification outside the window. */
  notify(id: string, news: ChatNews): Promise<void>;
  clearNotice(id: string): Promise<void>;
  /** The user pressed a notification. */
  onOpen(callback: (id: string) => void): Unsubscribe;
}

/** What the turns of a chat changed in its folder. */
export interface ChangesApi {
  list(chatId: string): Promise<ChangesOverview>;
  /** `turnId` can be `ALL_TURNS`, here and below. */
  show(chatId: string, turnId: string): Promise<TurnChanges>;
  lines(chatId: string, turnId: string, path: string): Promise<FileLines>;
  /** `paths` is null for the whole turn. `overwrite` holds the `seen` of each later change that the user agreed to lose. */
  undo(chatId: string, turnId: string, paths: string[] | null, overwrite: Record<string, string>): Promise<UndoResult>;
  /** Takes the last undo back. */
  redo(chatId: string, turnId: string): Promise<UndoResult>;
  /** Undoes one part of a file, or puts it back. `seen` comes from `lines`. */
  movePart(chatId: string, turnId: string, path: string, part: number, isBack: boolean, seen: string): Promise<UndoResult>;
  /** Notes that the user looked at these files, or takes that away. `paths` is null for all. */
  keep(chatId: string, turnId: string, paths: string[] | null, isKept: boolean): Promise<void>;
  /** The turns that were running when DRAM closed. Each one comes once. */
  takeCut(): Promise<TurnNews[]>;
  /** How much room all copies take, in bytes. */
  size(): Promise<number>;
  deleteAll(): Promise<void>;
  onTurn(callback: (news: TurnNews) => void): Unsubscribe;
  /** A turn waits for a copy of the folder, or has waited long enough. */
  onCopying(callback: (news: CopyNews) => void): Unsubscribe;
}

/** The "Done when" check of each chat. */
export interface ChecksApi {
  list(): Promise<ChatCheck[]>;
  set(chatId: string, check: DoneCheck): Promise<void>;
  /** Runs the command now, and accepts the files that must not change as they are. */
  run(chatId: string): Promise<void>;
  /** Sends the last failure to the agent. */
  send(chatId: string): Promise<void>;
  stop(chatId: string): Promise<void>;
  onChanged(callback: (news: ChatCheck) => void): Unsubscribe;
  onMessage(callback: (message: CheckMessage) => void): Unsubscribe;
}

/** Moves the work of a chat to a new one. */
export interface HandoverApi {
  /** Makes what the new agent is told, from DRAM's own record. Nothing is sent. `at` is the number of turns to tell. */
  build(chatId: string, kind: HandoverKind, at?: number): Promise<Brief>;
  /** Starts the agent and adds the new chat, which is empty. Returns its id. */
  start(chatId: string, kind: HandoverKind, engineId: string, options: HandoverOptions): Promise<string>;
  /** This chat with all that it came from, and all that came from those. */
  tree(chatId: string): Promise<ChatTree>;
}

export interface CompareApi {
  /** Starts both agents, and adds two chats in two equal copies of this chat's project. Nothing is sent. */
  start(chatId: string, left: string, right: string): Promise<StartedComparison>;
}

/** Several agents on one goal. Each change comes back through `onChanged`. */
export interface TeamsApi {
  list(): Promise<Team[]>;
  /** Makes the team's copy of this chat's project, and the chat of the lead. */
  start(request: TeamRequest): Promise<StartedTeam>;
  /** The user approved these tasks. */
  run(teamId: string, tasks: PlannedTask[]): Promise<void>;
  pause(teamId: string): Promise<void>;
  goOn(teamId: string): Promise<void>;
  tryAgain(teamId: string, taskId: string, engineId: string): Promise<void>;
  accept(teamId: string, taskId: string): Promise<void>;
  onChanged(callback: (team: Team | { id: string; isGone: true }) => void): Unsubscribe;
  onMessage(callback: (message: TeamMessage) => void): Unsubscribe;
}

/** Separate copies of a project. `seen` comes from the last look, and names what the user agreed to. */
export interface WorktreesApi {
  list(): Promise<WorktreeSummary[]>;
  /** What is only in the copy. */
  look(id: string): Promise<WorktreeWork>;
  lines(id: string, path: string): Promise<FileLines>;
  bringBack(id: string, seen: string): Promise<UndoResult>;
  remove(id: string, seen: string): Promise<void>;
  /** Shows the folder in the computer's own file window. */
  open(id: string): Promise<void>;
}

/** What the user sets up once for every agent. Tool servers have `ToolsApi`. */
export interface BrainApi {
  rules(): Promise<RulesOverview>;
  /** Opens the rules in the user's own editor. Makes the file first when there is none. */
  openRules(): Promise<void>;
  skills(): Promise<SkillOverview>;
  /** Writes an example and opens it in the user's own editor. */
  makeSkill(): Promise<void>;
  openSkills(): Promise<void>;
  openSkill(id: string): Promise<void>;
  turnSkill(id: string, isOn: boolean): Promise<void>;
  /** What the user has already of these skills that an agent proposes. Each is a whole `SKILL.md`. */
  compareSkills(texts: string[]): Promise<ProposalState[]>;
  /** Saves one. Only ever called for a text that the user had on screen in full, and chose to save. */
  addSkill(text: string): Promise<void>;
  /** Whether new chats tell agents how to propose a skill. */
  letSuggestSkills(isOn: boolean): Promise<void>;
  memory(): Promise<MemoryOverview>;
  /** Opens the memory in the user's own editor. Makes the file first when there is none. */
  openMemory(): Promise<void>;
  /** Adds one line. Only ever called for a line that the user typed, or saw in full and chose to add. */
  remember(line: string): Promise<void>;
  /** For each line, whether it is in the memory already. */
  remembers(lines: string[]): Promise<boolean[]>;
  /** Whether new chats tell agents how to propose a line. */
  letSuggest(isOn: boolean): Promise<void>;
}

/** The user's list of tool servers, and the secrets in it. */
export interface ToolsApi {
  list(): Promise<ToolOverview>;
  /** Opens the list in the user's own editor. */
  openFile(): Promise<void>;
  /** Takes the approval of a server back. */
  askAgain(name: string): Promise<void>;
  /** What a server's entry says now, for the form that changes it. */
  form(name: string): Promise<ToolServerForm>;
  /** Writes a new or changed server to the file. It is not approved by this. */
  save(form: ToolServerForm): Promise<void>;
  turn(name: string, isOn: boolean): Promise<void>;
  /** The names of its tools. Null when the user did not want the test, or stopped it. */
  test(name: string): Promise<string[] | null>;
  stopTest(name: string): Promise<void>;
  remove(name: string): Promise<void>;
}

/** The user's saved keys. No value ever comes back. */
export interface KeysApi {
  list(): Promise<KeyOverview>;
  add(name: string, value: string): Promise<void>;
  /** Main asks for the value. False when the user gave none. */
  replace(name: string): Promise<boolean>;
  forget(name: string): Promise<void>;
  /** Main asks first. False when the user said no. */
  give(name: string, engineId: string, variable: string): Promise<boolean>;
  takeBack(name: string, engineId: string, variable: string): Promise<void>;
  /** Stops the agent and starts it, so that it has the keys as they are now. Fails while it is at work. */
  restart(engineId: string): Promise<void>;
}

/** The look of DRAM. A theme is named by its id, and only main knows the files. */
export interface ThemesApi {
  list(): Promise<ThemeOverview>;
  /** Shows a theme until the user decides. Null goes back to the chosen one. */
  try(id: string | null): Promise<void>;
  choose(id: string): Promise<void>;
  reset(): Promise<void>;
  /** Writes a copy to the user's folder, chooses it, and opens the file. */
  copy(id: string): Promise<void>;
  openFile(id: string): Promise<void>;
  openFolder(): Promise<void>;
  onChanged(callback: (overview: ThemeOverview) => void): Unsubscribe;
}

/** The user's own files for shortcuts and layout. */
export interface YoursApi {
  get(): Promise<Yours>;
  /** Changes only the names in `part`, and takes those in `drop` out of the file. */
  save(name: YoursName, part: Record<string, unknown>, drop?: string[]): Promise<void>;
  /** Gives where the old file is now, or null when there was none. */
  reset(name: YoursName): Promise<string | null>;
  openFile(name: YoursName): Promise<void>;
  /** Starts DRAM again, in safe mode or not. */
  restart(isSafe: boolean): Promise<void>;
  onChanged(callback: <Name extends YoursName>(name: Name, state: Yours[Name]) => void): Unsubscribe;
}

/** The commands that the user wrote. A command is named by its id, and only main knows the files. */
export interface OwnCommandsApi {
  list(): Promise<OwnCommandOverview>;
  /** Makes a new command from DRAM's example, and opens its file. */
  make(): Promise<void>;
  /** Moves the file to the bin. */
  remove(id: string): Promise<void>;
  openFile(id: string): Promise<void>;
  openFolder(): Promise<void>;
  onChanged(callback: (overview: OwnCommandOverview) => void): Unsubscribe;
}

/** The user's own panels. */
export interface PanelsApi {
  list(): Promise<PanelOverview>;
  /** `version` is what the user saw. With `isBare` it gets no powers. */
  open(id: string, version: string, isBare: boolean): Promise<OpenedPanel>;
  close(run: string): Promise<void>;
  allow(id: string, version: string): Promise<void>;
  takeBack(id: string): Promise<void>;
  /** Makes a new panel from DRAM's example, and opens its folder. */
  make(): Promise<void>;
  /** Moves the panel's folder to the bin. */
  remove(id: string): Promise<void>;
  /** Null opens the folder with all panels. */
  openFolder(id: string | null): Promise<void>;
  answer(id: string, answer: { value?: unknown; problem?: string }): void;
  tellChatChanged(): void;
  onChanged(callback: (overview: PanelOverview) => void): Unsubscribe;
  onAsk(callback: (id: string, ask: PanelAsk) => void): Unsubscribe;
  onKey(callback: (pressed: PanelKey) => void): Unsubscribe;
  onLeave(callback: () => void): Unsubscribe;
}

/** Plain model servers. A key goes in with `look`, and nothing gives it back. */
export interface ModelServersApi {
  list(): Promise<ModelServerList>;
  /** Asks the server for its models. Nothing is saved. */
  look(form: ModelServerForm): Promise<ModelServerLook>;
  /** Saves the server of the last look, with this model. Gives the id of its engine. */
  save(model: string): Promise<string>;
  remove(id: string): Promise<void>;
}

export interface CanvasApi {
  getStatus(): Promise<any>;
  sendA2UIAction(action: Dict): Promise<any>;
  pushA2UI(options: Dict): Promise<any>;
  reset(): Promise<any>;
  snapshot(): Promise<any>;
}

export interface StorageApi {
  get(key: string): Promise<any>;
  set(key: string, value: unknown): Promise<any>;
  delete(key: string): Promise<any>;
  getAll(): Promise<Record<string, unknown>>;
  isEncrypted(): Promise<boolean>;
  wipe(): Promise<any>;
}

export interface BridgeNamespace {
  [methodName: string]: any;
}

export interface DramBridgeApi {
  storage: StorageApi;
  gateway: BridgeNamespace;
  chats: ChatsApi;
  agents: AgentsApi;
  changes: ChangesApi;
  checks: ChecksApi;
  handover: HandoverApi;
  compare: CompareApi;
  teams: TeamsApi;
  worktrees: WorktreesApi;
  tools: ToolsApi;
  keys: KeysApi;
  brain: BrainApi;
  themes: ThemesApi;
  yours: YoursApi;
  ownCommands: OwnCommandsApi;
  panels: PanelsApi;
  modelServers: ModelServersApi;
  window: BridgeNamespace;
  shell: BridgeNamespace;
  dialog: BridgeNamespace;
  app: BridgeNamespace;
  fs: BridgeNamespace;
  canvas: CanvasApi;
  util: BridgeNamespace;
  localVoice: BridgeNamespace;
  updater: BridgeNamespace;
  socket: SocketApi;
  on(channel: string, callback: (...args: any[]) => void): Unsubscribe;
  platform: string;
  path: PathApi;
}
