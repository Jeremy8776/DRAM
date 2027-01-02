/** Words about separate copies of a project. Pure. */
import type { ChangedFile } from '../../shared/types/changes.js';
import type { WorktreeWork } from '../../shared/types/worktrees.js';
import { filesText } from './changes-text.js';

export const NO_SANDBOX = 'A separate copy is not a sandbox. An agent can still reach your other files and the history of the project if you allow it, or if it does not ask.';

/** What a copy does not have. */
export const NOT_IN_COPY = 'Files that git ignores, such as installed packages, are not in it, unless the project names them in a .worktreeinclude file.';

export const ABOUT = [
    'DRAM makes a copy of the whole project in another folder, as it is now, with the changes that are not committed yet. The agent works there, and your own folder stays as it is until you bring the work back.',
    NOT_IN_COPY,
    NO_SANDBOX
].join('\n\n');

const all = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');
const isOnlyThere = ({ state }: ChangedFile) => state !== 'as-left';

/** What would be lost with the copy. Empty when that is nothing. */
export function workText({ files, commits, outOfReach }: WorktreeWork): string {
    const changed = files.filter(isOnlyThere).length;
    return all([
        ...(changed ? [`${filesText(changed)} with changes that the project does not have`] : []),
        ...(commits ? [`${commits} ${commits === 1 ? 'commit' : 'commits'} that no branch holds`] : []),
        ...(outOfReach.length ? [`${filesText(outOfReach.length)} that DRAM cannot compare`] : [])
    ]);
}

export type BringBack = { canBring: boolean; message: string; notes: string[] };

/** What the user reads before the work goes to the project. */
export function bringBackText({ project, files, commits, outOfReach }: WorktreeWork): BringBack {
    const wanted = files.filter(isOnlyThere);
    const stuck = wanted.filter(({ state }) => state === 'later' || state === 'blocked');
    const notes = [
        ...(commits ? [`${commits} ${commits === 1 ? 'commit stays' : 'commits stay'} in the copy. Only the files go to the project.`] : []),
        ...(outOfReach.length ? [`DRAM cannot bring these back, because they are very large or another git project. Copy them yourself:\n${outOfReach.join('\n')}`] : [])
    ];
    if (wanted.length === 0) return { canBring: false, message: 'The project has every change from this copy already.', notes };
    if (stuck.length > 0) {
        return {
            canBring: false, notes,
            message: `${filesText(stuck.length)} changed in the project too, so DRAM writes nothing. Change ${stuck.length === 1 ? 'it' : 'each one'} back there, or make it the same as in the copy. Then try again.`
        };
    }
    return { canBring: true, message: `${filesText(wanted.length)} will change in ${project}. Nothing is committed, so you can look at it there first.`, notes };
}

const STATES = { undone: '', 'as-left': 'the project has this already', later: 'changed in the project too', blocked: '' };
const KINDS = { added: 'new', deleted: 'deleted', changed: '' };

export function aboutFile({ kind, added, removed, state, why }: ChangedFile): string {
    return [KINDS[kind], added === null ? 'not text' : `+${added} -${removed}`, STATES[state], state === 'blocked' ? why : ''].filter(Boolean).join(', ');
}

/** What a review in a separate copy has to know, because the text names files by their old place. */
const IN_COPY = 'You work in a separate copy of the project. A path below can point to the original folder. Use the same file in your own folder, and leave the original alone.';

/** Puts that line in the text, or takes it out. The user's own changes to the text stay. */
export function withCopyWords(text: string, isInCopy: boolean): string {
    const without = text.replace(`${IN_COPY}\n\n`, '');
    if (!isInCopy) return without;
    const start = without.indexOf('\n\n');
    return start < 0 ? `${IN_COPY}\n\n${without}` : `${without.slice(0, start + 2)}${IN_COPY}\n\n${without.slice(start + 2)}`;
}
