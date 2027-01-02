/** What the first page says and chooses. No page needed, so that it can be tested alone. */

export interface ListedEngine {
    id: string;
    name: string;
    isAvailable: boolean;
}

/**
 * Keeps what the user chose. With nothing chosen, the only one there is the choice. Of several, DRAM prefers none:
 * the user says it, or `current` is what they already use.
 */
export function firstChoice(engines: ListedEngine[], chosen: string | null, current: string | null): string | null {
    const ready = engines.filter(({ isAvailable }) => isAvailable);
    const wanted = [chosen, current].find((id) => id !== null && ready.some((each) => each.id === id));
    return wanted ?? (ready.length === 1 ? ready[0].id : null);
}

export function readyText(engines: ListedEngine[]): string {
    const missing = engines.filter(({ isAvailable }) => !isAvailable).map(({ name }) => name);
    if (missing.length === engines.length) {
        return 'DRAM found no agent on this computer yet. Look for one, or add a model server. You see what each one needs before anything is downloaded.';
    }
    return missing.length > 0 ? `DRAM can also talk to ${missing.join(' and ')}, which it did not find here.` : '';
}
