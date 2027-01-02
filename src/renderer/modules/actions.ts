/**
 * The one list of what the user can do in DRAM. The list of commands and the shortcuts both come from here.
 *
 * Each part of DRAM registers its own commands, and a part that is taken out takes them along. Invariants:
 * - A command is offered only while it would work.
 * - An id is the name in the user's file of shortcuts, so it never changes. One with ":" is made for the moment,
 *   such as for an open chat, and can have no keys.
 */
export interface Action {
    id: string;
    title: string;
    group: string;
    /** The keys that DRAM gives it. The user's own come first. */
    keys?: string;
    /** More words to find it by. */
    words?: string;
    /** Left out when it always works. */
    isReady?(): boolean;
    /** Its keys work while a dialog is open too. */
    isAlways?: boolean;
    run(): unknown;
}

const sources = new Map<string, () => Action[]>();

/** `list` is asked each time, so it can follow what is there now. Gives a way to take them out again. */
export function registerActions(owner: string, list: () => Action[]): () => void {
    sources.set(owner, list);
    return () => { if (sources.get(owner) === list) sources.delete(owner); };
}

export function allActions(): Action[] {
    const seen = new Set<string>();
    return [...sources.values()].flatMap((list) => list()).filter(({ id }) => !seen.has(id) && seen.add(id));
}

export const isReady = (action: Action): boolean => action.isReady?.() ?? true;
export const canHaveKeys = ({ id }: Pick<Action, 'id'>): boolean => !id.includes(':');

/** The commands that have all the typed words, those whose title starts with them first. */
export function findActions(text: string, actions: Action[]): Action[] {
    const typed = text.trim().toLowerCase();
    if (!typed) return actions;
    const words = typed.split(/\s+/);
    const rank = ({ title }: Action) => {
        const lower = title.toLowerCase();
        return lower.startsWith(typed) ? 0 : lower.includes(typed) ? 1 : 2;
    };
    return actions
        .filter(({ title, group, words: more = '' }) => { const all = `${title} ${group} ${more}`.toLowerCase(); return words.every((word) => all.includes(word)); })
        .sort((a, b) => rank(a) - rank(b));
}
