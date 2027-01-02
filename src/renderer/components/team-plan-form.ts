/**
 * The plan of a team while the user can still change it.
 *
 * Invariant: what the user typed stays until the team starts, or until the lead writes a new plan.
 */
import { MAX_TASK_DETAILS, MAX_TASK_TITLE, MAX_TASKS } from '../../shared/types/teams.js';
import type { PlannedTask, Team } from '../../shared/types/teams.js';
import { plainError } from '../modules/agent-text.js';
import { getEngines } from '../modules/chat-engines.js';
import { freeId, withoutTask } from '../modules/team-text.js';
import { add } from './dialog-utils.js';

/** By team. `from` is the plan that it began as. */
const drafts = new Map<string, { from: string; tasks: PlannedTask[] }>();

function draftOf({ id, tasks, workers }: Team): PlannedTask[] {
    const from = JSON.stringify(tasks);
    const known = drafts.get(id);
    if (known?.from === from) return known.tasks;
    const draft = tasks.length > 0 ? tasks.map(({ id: taskId, title, details, engineId, after }) => ({ id: taskId, title, details, engineId, after: [...after] }))
        : [{ id: '1', title: '', details: '', engineId: workers[0], after: [] }];
    drafts.set(id, { from, tasks: draft });
    return draft;
}

export const forgetDraft = (teamId: string): void => { drafts.delete(teamId); };

function addTask(list: HTMLElement, team: Team, task: PlannedTask, at: number, redraw: (focus?: string) => void): void {
    const tasks = draftOf(team);
    const item = add(list, 'li', 'team-card team-edit');
    const head = add(item, 'div', 'team-edit-head');
    add(head, 'span', 'team-number', String(at + 1));
    const title = add(head, 'input', 'mono-input') as HTMLInputElement;
    Object.assign(title, { type: 'text', value: task.title, placeholder: 'Title of this task', maxLength: MAX_TASK_TITLE, autocomplete: 'off' });
    title.dataset.key = `title ${task.id}`;
    title.setAttribute('aria-label', `Title of task ${at + 1}`);
    title.addEventListener('input', () => { task.title = title.value; });
    // The names of the tasks stand below the others too.
    title.addEventListener('change', () => redraw());
    const gone = add(head, 'button', 'canvas-header-btn', '×') as HTMLButtonElement;
    Object.assign(gone, { type: 'button', title: 'Take this task out', disabled: tasks.length === 1 });
    gone.setAttribute('aria-label', `Take out task ${at + 1}`);
    gone.addEventListener('click', () => {
        tasks.splice(0, tasks.length, ...withoutTask(tasks, task.id));
        redraw(`title ${tasks[Math.min(at, tasks.length - 1)].id}`);
    });

    const details = add(item, 'textarea', 'mono-input team-details') as HTMLTextAreaElement;
    Object.assign(details, { value: task.details, placeholder: 'What the agent must know and do, and how to see that it is done', maxLength: MAX_TASK_DETAILS, rows: 4 });
    details.dataset.key = `details ${task.id}`;
    details.setAttribute('aria-label', `What to do in task ${at + 1}`);
    details.addEventListener('input', () => { task.details = details.value; });

    const row = add(item, 'div', 'team-edit-row');
    const agent = add(row, 'select', 'mono-input') as HTMLSelectElement;
    agent.setAttribute('aria-label', `Agent for task ${at + 1}`);
    agent.dataset.key = `agent ${task.id}`;
    for (const id of team.workers) agent.add(new Option(getEngines().find((engine) => engine.id === id)?.name ?? id, id, false, id === task.engineId));
    agent.addEventListener('change', () => { task.engineId = agent.value; });
    if (tasks.length < 2) return;
    const waits = add(row, 'fieldset', 'team-after');
    add(waits, 'legend', '', 'Waits for');
    tasks.forEach((other, number) => {
        if (other === task) return;
        const label = add(waits, 'label', 'team-chip');
        label.title = other.title || `Task ${number + 1}`;
        const box = add(label, 'input', '') as HTMLInputElement;
        Object.assign(box, { type: 'checkbox', checked: task.after.includes(other.id) });
        box.dataset.key = `after ${task.id} ${other.id}`;
        box.setAttribute('aria-label', `Task ${at + 1} waits for task ${number + 1}, ${other.title || 'without a title'}`);
        add(label, 'span', '', String(number + 1));
        box.addEventListener('change', () => { task.after = box.checked ? [...task.after, other.id] : task.after.filter((id) => id !== other.id); });
    });
}

/** `redraw` draws the panel again, with the focus on the field that has this key. */
export function drawPlanForm(body: HTMLElement, team: Team, redraw: (focus?: string) => void): void {
    const tasks = draftOf(team);
    const form = add(body, 'form', 'team-plan') as HTMLFormElement;
    const list = add(form, 'ol', 'team-cards');
    tasks.forEach((task, at) => addTask(list, team, task, at, redraw));
    const more = add(form, 'button', 'dialog-choice-button team-add', 'Add a task') as HTMLButtonElement;
    Object.assign(more, { type: 'button', disabled: tasks.length >= MAX_TASKS });
    more.addEventListener('click', () => {
        const id = freeId(tasks);
        tasks.push({ id, title: '', details: '', engineId: team.workers[tasks.length % team.workers.length], after: [] });
        redraw(`title ${id}`);
    });
    const foot = add(form, 'div', 'team-foot');
    const status = add(foot, 'p', 'agents-status');
    status.setAttribute('role', 'alert');
    const start = add(foot, 'button', 'dialog-choice-button yes team-main', `Start ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`) as HTMLButtonElement;
    start.type = 'submit';
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (start.disabled) return;
        start.disabled = true;
        try {
            await window.dram.teams.run(team.id, tasks);
            forgetDraft(team.id);
        } catch (err) {
            start.disabled = false;
            status.textContent = plainError(err);
            status.dataset.tone = 'bad';
        }
    });
}
