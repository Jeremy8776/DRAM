/**
 * Remembers which agent session belongs to which DRAM chat, per engine.
 * Kept out of `settings.` and `gateway.`, because a change there rewrites an engine's config file.
 */
const MAX_SAVED = 50;

export function createSavedSessions(stateManager: any, engineId: string) {
  const key = `agentSessions.${engineId}`;
  const all = (): Record<string, string> => stateManager.get(key) || {};
  return {
    get(sessionKey: string): string | null {
      const id = all()[sessionKey];
      return typeof id === 'string' ? id : null;
    },
    /** The agent sessions that some chat in DRAM has. */
    ids: (): string[] => Object.values(all()),
    /** Null forgets the chat. The oldest chats are forgotten when there are too many. */
    async set(sessionKey: string, sessionId: string | null): Promise<void> {
      const entries = Object.entries(all()).filter(([name]) => name !== sessionKey);
      if (sessionId) entries.push([sessionKey, sessionId]);
      await stateManager.set(key, Object.fromEntries(entries.slice(-MAX_SAVED)));
    }
  };
}
