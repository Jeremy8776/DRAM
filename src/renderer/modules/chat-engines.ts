/**
 * Which engine each chat uses. `state.connected` is always about the chat on screen, so an engine that
 * stops says nothing about a chat with another one.
 */
import type { ChatEngine } from '../../shared/types/chat.js';
import { state } from './state.js';

let engines: ChatEngine[] = [];
let defaultEngineId: string | null = null;

export function setEngines(known: ChatEngine[], defaultId: string | null): void {
    engines = known;
    defaultEngineId = defaultId;
}

export function setDefaultEngine(id: string): void {
    defaultEngineId = id;
}

export const getEngines = () => engines;

/** The chat's own engine, or the one for new chats. */
export function engineIdOf(sessionId: string): string | null {
    return state.sessions.find(({ id }) => id === sessionId)?.engineId ?? defaultEngineId;
}

export function engineOf(sessionId: string): ChatEngine | undefined {
    const id = engineIdOf(sessionId);
    return engines.find((engine) => engine.id === id);
}

/** True when the chat on screen uses this engine. An engine without a name can only be that one. */
export function isOnScreen(engineId?: string | null): boolean {
    return !engineId || engineId === engineIdOf(state.currentSessionId);
}
