/**
 * The commands that "/" offers in a chat, and which of them a message means. Pure, except for `commandsOf`.
 *
 * Invariant: a text that is no command stays ordinary text, and is sent as it was typed.
 */
import type { SessionCommand } from '../../shared/types/session-info.js';
import { infoOf } from './session-info.js';

/** Today only the agent's own. DRAM's own commands can join this list later. */
export const commandsOf = (chatId: string): SessionCommand[] => infoOf(chatId)?.commands ?? [];

/** The commands that fit what is typed so far, the best first. Empty when the text is more, or other, than a command's name. */
export function matchCommands(text: string, commands: SessionCommand[]): SessionCommand[] {
    const typed = /^\/(\S*)$/.exec(text)?.[1].toLowerCase();
    if (typed === undefined) return [];
    const rank = ({ name }: SessionCommand) => {
        const lower = name.toLowerCase();
        if (lower === typed) return 0;
        return lower.startsWith(typed) ? 1 : lower.includes(typed) ? 2 : 3;
    };
    return commands.filter((command) => rank(command) < 3).sort((a, b) => rank(a) - rank(b));
}

/** The command that still needs its input, or null. */
export function commandWaiting(text: string, commands: SessionCommand[]): SessionCommand | null {
    return commands.find(({ name, hint }) => hint && /^\s+$/.test(text.slice(name.length + 1)) && text.startsWith(`/${name}`)) ?? null;
}
