/** What the team panel says and how it sorts the tasks. Pure. */
import type { MessagePart } from '../../shared/types/message-parts.js';
import type { PlannedTask, Team, TeamTask } from '../../shared/types/teams.js';
import { durationText } from './compare-text.js';
import { NO_SANDBOX } from './worktree-text.js';

export const TEAM_INTRO = 'A lead reads the project and splits the goal into tasks. You read and change that plan before anything starts. Then several agents work at the same time, each in its own separate copy, and DRAM puts their work together.';

export const TEAM_NOTES = [
    'Your project stays as it is until you press "Bring back" at the end. Each agent uses tokens of its own.',
    NO_SANDBOX
];

/** A task as the user sees it. `asks` is a question of its agent that waits for an answer. */
export type Column = 'needs' | 'working' | 'waiting' | 'done';

export const COLUMNS: { id: Column; title: string }[] = [
    { id: 'needs', title: 'Needs you' },
    { id: 'working', title: 'Working' },
    { id: 'waiting', title: 'Waiting' },
    { id: 'done', title: 'Done' }
];

export function columnOf({ state }: Pick<TeamTask, 'state'>, asks: boolean): Column {
    if (state === 'stuck' || (state === 'working' && asks)) return 'needs';
    if (state === 'joining') return 'working';
    return state;
}

const count = (number: number, one: string, more = `${one}s`) => `${number} ${number === 1 ? one : more}`;

/** One line about the whole team. */
export function teamLine({ tasks }: Pick<Team, 'tasks'>, asks: (task: TeamTask) => boolean): string {
    const number = (column: Column) => tasks.filter((task) => columnOf(task, asks(task)) === column).length;
    const tokens = tasks.reduce((sum, task) => sum + (task.tokens ?? 0), 0);
    return [
        `${number('done')} of ${count(tasks.length, 'task')} done`,
        ...(number('working') ? [`${number('working')} at work`] : []),
        ...(number('needs') ? [`${number('needs')} ${number('needs') === 1 ? 'needs' : 'need'} you`] : []),
        ...(tokens ? [`${tokens.toLocaleString('en-GB')} tokens`] : [])
    ].join(' · ');
}

export const PHASES: Record<Team['phase'], string> = {
    planning: 'The lead reads the project and writes the plan.',
    draft: 'Read the plan, and change what you want. Nothing has started yet.',
    running: '',
    paused: 'Paused. What is at work goes on, and nothing new starts.',
    reviewing: 'All tasks are done. The lead checks the whole.',
    done: 'The work is ready in the team’s copy. Look at it, and bring it back when you like it.'
};

export function timeText({ startedAt, endedAt }: Pick<TeamTask, 'startedAt' | 'endedAt'>, now: number): string {
    return startedAt === null ? '' : durationText((endedAt ?? now) - startedAt);
}

/** What came out of a task, in one line. */
export function resultLine({ files, tokens }: Pick<TeamTask, 'files' | 'tokens'>): string {
    return [files > 0 ? `${count(files, 'file')} changed` : 'no file changed', ...(tokens ? [`${tokens.toLocaleString('en-GB')} tokens`] : [])].join(' · ');
}

const MAX_NOW = 120;
const tail = (text: string) => {
    const line = text.trim().split('\n').filter((each) => each.trim()).at(-1)?.trim() ?? '';
    return line.length > MAX_NOW ? `${line.slice(0, MAX_NOW - 1)}…` : line;
};

/** What an agent does at this moment, from the end of its chat. */
export function nowDoing(messages: { role: string; content?: string; parts?: MessagePart[]; streaming?: boolean }[]): string {
    const last = messages.at(-1);
    if (last?.role !== 'assistant') return 'Starts';
    const part = last.parts?.at(-1);
    if (part?.type === 'tool') return tail(part.title || part.name);
    if (part?.type === 'diff') return tail(`Changes ${part.path}`);
    if (part?.type === 'thought') return 'Thinks';
    return tail(last.content || '') || 'Works';
}

/** An id that no task of this plan has. */
export function freeId(tasks: Pick<PlannedTask, 'id'>[]): string {
    let number = tasks.length + 1;
    while (tasks.some(({ id }) => id === String(number))) number++;
    return String(number);
}

/** Without this task. Those that waited for it now wait for what it waited for. */
export function withoutTask(tasks: PlannedTask[], gone: string): PlannedTask[] {
    const before = tasks.find(({ id }) => id === gone)?.after ?? [];
    return tasks.filter(({ id }) => id !== gone).map((task) => (task.after.includes(gone)
        ? { ...task, after: [...new Set([...task.after.filter((id) => id !== gone), ...before])].filter((id) => id !== task.id) } : task));
}
