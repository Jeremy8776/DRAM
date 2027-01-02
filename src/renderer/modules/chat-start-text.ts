/** What an empty chat says and offers. Pure. */
export interface Start {
    id: 'agent' | 'team' | 'saved' | 'commands';
    title: string;
    about: string;
}

interface Listener {
    name: string;
    usesFolder: boolean;
}

const lastPart = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

export function startText(engine: Listener | null, folder: string, isGone: boolean): string {
    if (!engine) return isGone ? 'The agent of this chat is not there any more' : 'Choose an agent to begin';
    return engine.usesFolder && folder ? `${engine.name} works in ${lastPart(folder)}` : `${engine.name} is listening`;
}

export function startsFor(engine: Listener | null): Start[] {
    return [
        ...(!engine ? [{ id: 'agent' as const, title: 'Choose an agent', about: 'See what is on this computer, and add more' }] : []),
        ...(engine?.usesFolder ? [{ id: 'team' as const, title: 'Start a team', about: 'Give one goal to several agents that work at the same time' }] : []),
        ...(engine && !engine.usesFolder ? [{ id: 'agent' as const, title: 'Add an agent for a folder', about: `${engine.name} does not work in a folder that you choose. An agent that does gives you Changes, Compare and Team` }] : []),
        { id: 'saved', title: 'Open an earlier chat', about: 'Search in everything that was said' },
        { id: 'commands', title: 'See all commands', about: 'Ctrl+K, from every page' }
    ];
}
