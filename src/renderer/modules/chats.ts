/**
 * Keeps DRAM's own copy of the chats: opens them at launch, and saves what is said and which tabs are open.
 *
 * Invariants:
 * - Nothing here waits for an engine. A chat can be read while its agent is gone.
 * - A chat whose messages could not be read is never saved over, until the user clears it.
 */
import { forgetModelCatalog } from './model-capabilities.js';
import { hasWork } from '../../shared/message-parts.js';
import type { ChatMatch, ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import { announceActivity } from './chat-activity.js';
import { setDefaultEngine, setEngines } from './chat-engines.js';
import { countImages, IMAGE_MARK, keepImages } from './saved-images.js';
import { state } from './state.js';
import { isParked } from './teams.js';

const NEW_TITLE = 'New chat';
const MAX_TITLE = 48;
/** How much of a growing reply can be lost when DRAM is killed. */
const SAVE_WHILE_GROWING_MS = 2000;

const api = () => window.dram?.chats;
const report = (what: string) => (err: any) => console.error(`[Chats] Could not ${what}:`, err?.message || err);
const find = (id: string) => state.sessions.find((session) => session.id === id);

let problem: string | null = null;
/** Something about the saved chats that the user should be told. */
export const getProblem = () => problem;

let defaultFolder = '';
/** Where a chat without a folder of its own works. */
export const getDefaultFolder = () => defaultFolder;

// ---- Opening ---------------------------------------------------------------

function toSession({ id, title, engineId, folder, started, from, worktree, pair, isUnseen }: ChatRecord) {
    return {
        id, name: title, engineId, folder, started, from, worktree, pair, messages: [] as any[], isUnreadable: false,
        isUnseen: Boolean(isUnseen), isSavedUnseen: Boolean(isUnseen),
        sessionCost: 0, sessionInputTokens: 0, sessionOutputTokens: 0, localRequestCount: 0,
        localProviderRequests: {}, localModelUsage: {}, sessionStartedAt: Date.now()
    };
}

const fromSaved = ({ role, content, failed, parts, changes, byDram, asked, images, imageFiles, usage, notice }: ChatMessage) => ({
    id: crypto.randomUUID(), role, content: imageFiles?.length && content === IMAGE_MARK ? '' : content, parts, changes, usage, streaming: false,
    meta: role === 'notice' ? { notice, count: notice?.count } : { failed, byDram, asked, savedImages: images, imageFiles }
});

async function open(chat: ChatRecord) {
    const session = toSession(chat);
    try {
        session.messages = (await api().getMessages(chat.id)).map(fromSaved);
        for (const { usage } of session.messages) {
            session.sessionInputTokens += usage?.inputTokens ?? 0;
            session.sessionOutputTokens += usage?.outputTokens ?? 0;
            session.sessionCost += usage?.cost ?? 0;
        }
    } catch (err) {
        report('read a chat')(err);
        session.isUnreadable = true;
        session.messages = [{
            id: crypto.randomUUID(), role: 'note', streaming: false, meta: {},
            content: 'DRAM could not read the saved messages of this chat. The file was left as it is, so nothing new is saved here. Open a new chat, or clear this one to start again.'
        }];
    }
    return session;
}

/** Fills the state with the tabs of last time. `wanted` is a chat to show first. */
export async function loadChats(wanted: string | null = null): Promise<void> {
    if (!api()) return;
    const saved = await api().list();
    setEngines(saved.engines, saved.defaultEngineId);
    ({ defaultFolder, problem } = saved);

    const ids = wanted && !saved.open.includes(wanted) ? [...saved.open, wanted] : saved.open;
    const chats = ids.map((id) => saved.chats.find((chat) => chat.id === id)).filter(Boolean) as ChatRecord[];
    const sessions = await Promise.all(chats.map(open));
    state.sessions = sessions;
    if (sessions.length === 0) addSession(newId());
    const shown = [wanted, saved.active].find((id) => id && find(id)) || state.sessions[0].id;
    state.currentSessionId = shown;
    state.sessionKey = shown;
    saveTabs();

    api().onChanged((chat) => {
        const session = find(chat.id);
        if (session) Object.assign(session, { name: chat.title, engineId: chat.engineId, folder: chat.folder, started: chat.started, from: chat.from, worktree: chat.worktree, pair: chat.pair });
        announceChange();
    });
    window.dram.gateway.onEngineChanged(({ engineId }) => {
        setDefaultEngine(engineId);
        forgetModelCatalog();
        announceChange();
    });
    window.addEventListener('dram:state:changed', (event: any) => {
        if (event.detail?.key !== 'settings.workspacePath') return;
        api().list().then((now) => {
            ({ defaultFolder } = now);
            announceChange();
        }).catch(report('read the workspace folder'));
    });
}

const announceChange = () => window.dispatchEvent(new CustomEvent('dram:chat:changed'));

/** After an agent was added or removed. */
export async function refreshEngines(): Promise<void> {
    const { engines, defaultEngineId } = await api().list();
    setEngines(engines, defaultEngineId);
    announceChange();
}

/** Also learns again what each engine can do, because some of that is known only while it runs. */
export async function listChats(): Promise<ChatRecord[]> {
    const { chats, engines, defaultEngineId } = await api().list();
    setEngines(engines, defaultEngineId);
    return chats;
}

/** The saved chats that have every one of these words, in what was said or in what the list shows. */
export const findChats = (question: string): Promise<ChatMatch[]> => api().search(question);

/** Brings a saved chat back as a tab. Returns false when it is gone. */
export async function reopen(id: string): Promise<boolean> {
    if (find(id)) return true;
    const chat = (await listChats()).find((each) => each.id === id);
    if (!chat) return false;
    const session = await open(chat);
    // A second click may have opened it in the meantime.
    if (!find(id)) state.sessions.push(session);
    return true;
}

export const newId = () => `chat-${crypto.randomUUID()}`;

/** Adds an empty chat. Main gets the message before any other about this chat, so there is nothing to wait for. */
export function addSession(id: string, title = NEW_TITLE) {
    const session = toSession({ id, title, engineId: null, folder: null, started: false, createdAt: 0, updatedAt: 0 });
    state.sessions.push(session);
    api()?.create(id, title).catch(report('save a new chat'));
    return session;
}

// ---- Saving ----------------------------------------------------------------

export function saveTabs(): void {
    const open = state.sessions.filter(({ id }) => id === state.currentSessionId || !isParked(id));
    api()?.setTabs(open.map(({ id }) => id), state.currentSessionId).catch(report('save the tabs'));
}

const toSaved = ({ role, content, meta, parts, changes, usage }: any): ChatMessage => ({
    role: role === 'user' || role === 'assistant' || role === 'notice' ? role : 'note',
    ...(role === 'notice' ? { notice: { ...meta.notice, count: meta.count } } : {}),
    content: String(content || '') || (countImages(meta) ? IMAGE_MARK : ''),
    ...(countImages(meta) ? { images: countImages(meta) } : {}),
    ...(meta?.imageFiles?.length ? { imageFiles: meta.imageFiles } : {}),
    ...(meta?.byDram ? { byDram: meta.byDram } : {}),
    ...(meta?.asked !== undefined ? { asked: meta.asked } : {}),
    ...(meta?.failed ? { failed: true } : {}),
    ...(hasWork(parts) ? { parts } : {}),
    ...(changes ? { changes } : {}),
    ...(usage ? { usage } : {})
});

const savedMessages = (session: any): ChatMessage[] => session.messages.map(toSaved);

const waiting = new Map<string, ReturnType<typeof setTimeout>>();

/** Takes the chat itself, because its tab can be closed before its images are saved. */
function write(session: any): void {
    api().saveMessages(session.id, savedMessages(session)).catch(report('save a chat'));
    // A chat without messages was cleared in the meantime.
    void keepImages(session.id, session.messages).then((hasNames) => { if (hasNames && session.messages.length > 0) write(session); });
}

function save(id: string): void {
    clearTimeout(waiting.get(id));
    waiting.delete(id);
    const session = find(id);
    if (!session || session.isUnreadable) return;
    // Notes alone are no conversation.
    if (session.messages.every(({ role }) => role !== 'user' && role !== 'assistant')) return;
    if (session.name === NEW_TITLE) nameAfterFirstMessage(session);
    write(session);
}

/** Saves one chat, after everything that happens in this moment. `soon` is for a reply that still grows. */
export function rememberChat(id: string, { soon = false } = {}): void {
    if (!api() || (soon && waiting.has(id))) return;
    clearTimeout(waiting.get(id));
    waiting.set(id, setTimeout(() => save(id), soon ? SAVE_WHILE_GROWING_MS : 0));
}

/** The user cleared the chat. It stays, and may get another engine or folder. */
export function forgetMessages(id: string): void {
    clearTimeout(waiting.get(id));
    waiting.delete(id);
    const session = find(id);
    if (session) Object.assign(session, { isUnreadable: false, isUnseen: false });
    announceActivity();
    api()?.saveMessages(id, []).catch(report('clear a chat'));
}

function nameAfterFirstMessage(session: any): void {
    const first = session.messages.find(({ role }) => role === 'user')?.content;
    const line = String(first || '').split('\n').find((each) => each.trim())?.trim().replace(/\s+/g, ' ');
    if (!line) return;
    session.name = line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
    api().rename(session.id, session.name).catch(report('name a chat'));
}

// ---- Closing ---------------------------------------------------------------

/** After its tab is closed: a chat in which nothing was said is not worth keeping. */
export function closeChat(session: any): void {
    if (session.messages.length === 0 && !session.started) api()?.remove(session.id).catch(report('remove an empty chat'));
    else if (waiting.has(session.id)) {
        clearTimeout(waiting.get(session.id));
        waiting.delete(session.id);
        if (!session.isUnreadable && api()) write(session);
    }
}

export const deleteChat = (id: string) => api().remove(id);

export const placeChat = (id: string, place: { engineId?: string; folder?: string }) => api().place(id, place);
