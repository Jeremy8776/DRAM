/**
 * What the interface knows about teams of agents. The main process runs them (src/main/teams/teams.ts).
 *
 * Invariant: what DRAM tells an agent of a team goes out as a message in that agent's own chat, so the user can read
 * all of it, answer it, and stop it there.
 */
import type { Team, TeamMessage, TeamTask } from '../../shared/types/teams.js';
import { reopen, saveTabs } from './chats.js';
import { sendText } from './send-text.js';

export const TEAM_EVENT = 'dram:team:changed';

const known = new Map<string, Team>();

export const teamOf = (id: string): Team | undefined => known.get(id);

/** The team that this chat belongs to, with its task. A lead has none. */
export function membershipOf(chatId: string): { team: Team; task: TeamTask | null } | null {
    const own = known.get(chatId);
    if (own) return { team: own, task: null };
    for (const team of known.values()) {
        const task = team.tasks.find((each) => each.chatId === chatId);
        if (task) return { team, task };
    }
    return null;
}

/** Workers have no tab of their own unless the user opens one. The team panel and the list of chats show them. */
export const isWorker = (chatId: string): boolean => Boolean(membershipOf(chatId)?.task);

function take(news: Team | { id: string; isGone: true }): void {
    if ('isGone' in news) known.delete(news.id);
    else known.set(news.id, news);
    window.dispatchEvent(new CustomEvent(TEAM_EVENT, { detail: { id: news.id } }));
}

async function send({ chatId, runId, text, asked }: TeamMessage): Promise<void> {
    // The agent works on while the user looks at another chat.
    if (!await reopen(chatId)) return;
    saveTabs();
    sendText(chatId, text, 'brief', { runId, asked });
    window.dispatchEvent(new CustomEvent('dram:chat:changed'));
}

export async function initTeams(): Promise<void> {
    window.dram.teams.onChanged(take);
    window.dram.teams.onMessage((message) => {
        send(message).catch((err: any) => console.error('[Teams] Could not send a message:', err?.message || err));
    });
    try {
        for (const team of await window.dram.teams.list()) if (!known.has(team.id)) take(team);
    } catch (err) {
        console.error('[Teams] Could not read the teams:', err?.message || err);
    }
}
