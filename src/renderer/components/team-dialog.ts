/** Starts a team: the goal, the lead, the agents that may work, and the project. */
import { MAX_AT_ONCE, MAX_GOAL, USUAL_AT_ONCE } from '../../shared/types/teams.js';
import { plainError } from '../modules/agent-text.js';
import { engineIdOf } from '../modules/chat-engines.js';
import { getDefaultFolder, reopen } from '../modules/chats.js';
import { checkOf } from '../modules/checks.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { TEAM_INTRO, TEAM_NOTES } from '../modules/team-text.js';
import { showAgents } from './agents-window.js';
import { closeDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { addField, addOption, createFormDialog } from './form-dialog.js';
import { findAgents } from './handover-dialog.js';
import { openTeam } from './team-panel.js';

function addTick(parent: HTMLElement, text: string, isOn: boolean, value = ''): HTMLInputElement {
    const label = add(parent, 'label', 'team-tick');
    const box = Object.assign(add(label, 'input', '') as HTMLInputElement, { type: 'checkbox', value, checked: isOn });
    add(label, 'span', '', text);
    return box;
}

/** The folder of the project, which the user can change here. */
function addFolder(form: HTMLElement, start: string): () => string {
    let folder = start;
    const field = add(form, 'div', 'agents-field');
    add(field, 'span', 'agents-heading', 'Project');
    const row = add(field, 'div', 'team-folder');
    const name = add(row, 'span', 'team-folder-name', folder || 'No folder chosen');
    const pick = add(row, 'button', 'dialog-choice-button', 'Choose...') as HTMLButtonElement;
    pick.type = 'button';
    pick.setAttribute('aria-label', 'Choose the folder of the project');
    pick.addEventListener('click', async () => {
        const { canceled, filePaths } = await window.dram.dialog.showOpenDialog({ title: 'Project for this team', defaultPath: folder || undefined, properties: ['openDirectory'] });
        if (canceled || !filePaths?.[0]) return;
        [folder] = filePaths;
        name.textContent = folder;
    });
    return () => folder;
}

export async function showTeamDialog(chatId: string): Promise<void> {
    const agents = (await findAgents()).filter(({ usesFolder }) => usesFolder);
    const chat = state.sessions.find(({ id }) => id === chatId);
    const { box, form, open } = createFormDialog('Start a team', TEAM_INTRO, { isKept: true });
    box.classList.add('team-dialog');
    const goal = addField<HTMLTextAreaElement>(form, 'textarea', 'Goal', 'What should be there at the end? Say what matters, and what must stay as it is.');
    goal.maxLength = MAX_GOAL;
    // What the user typed already is often the goal.
    goal.value = (document.getElementById('message-input') as HTMLTextAreaElement | null)?.value.trim() ?? '';
    const folder = addFolder(form, chat?.worktree?.folder || chat?.folder || getDefaultFolder());

    const pair = add(form, 'div', 'compare-agents');
    const lead = addField<HTMLSelectElement>(pair, 'select', 'Lead', '');
    for (const { id, name } of agents) addOption(lead, id, name);
    lead.value = (agents.find(({ id }) => id === engineIdOf(chatId)) ?? agents[0])?.id ?? '';
    const limit = addField<HTMLSelectElement>(pair, 'select', 'At work at the same time', '');
    for (let number = 1; number <= MAX_AT_ONCE; number++) addOption(limit, String(number), `${number} ${number === 1 ? 'agent' : 'agents'}`);
    limit.value = String(USUAL_AT_ONCE);

    const group = add(form, 'fieldset', 'team-group');
    add(group, 'legend', 'agents-heading', 'Who may get a task');
    // Another agent may need a sign-in, or cost money, so the user adds it.
    const workers = agents.map(({ id, name }) => addTick(group, name, id === lead.value, id));
    if (agents.length === 1) add(group, 'p', 'agents-note', 'One agent can do several tasks at the same time, each in its own chat and copy.');
    const more = add(form, 'fieldset', 'team-group');
    add(more, 'legend', 'agents-heading', 'How it goes');
    const isPlanned = addTick(more, 'The lead writes the plan. Without this, you write the tasks yourself.', true);
    const hasReview = addTick(more, 'At the end, the lead checks the whole and mends what does not fit.', true);
    const check = checkOf(chatId);
    if (check?.isOn) add(form, 'p', 'agents-note', `A task is done only when this passes in its copy: ${check.command}`);
    for (const note of TEAM_NOTES) add(form, 'p', 'agents-note', note);

    const { next, say } = open('Start', goal, () => { });
    if (agents.length === 0) {
        next.disabled = true;
        say('No agent that works in a folder is ready on this computer yet.', 'bad');
        const button = add(form, 'button', 'dialog-choice-button yes', 'Add an agent...') as HTMLButtonElement;
        button.type = 'button';
        button.addEventListener('click', () => { void showAgents(); });
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (next.disabled) return;
        const chosen = workers.filter(({ checked }) => checked).map(({ value }) => value);
        if (!goal.value.trim()) return say('Write the goal first.', 'bad');
        if (chosen.length === 0) return say('Choose at least one agent for the work.', 'bad');
        next.disabled = true;
        say('Starting the lead, and making the team’s copy. A large project takes a while.');
        try {
            const { id, problem } = await window.dram.teams.start({
                chatId, folder: folder() || null, goal: goal.value, leadId: lead.value, workers: chosen, limit: Number(limit.value), hasReview: hasReview.checked, isPlanned: isPlanned.checked
            });
            const typed = document.getElementById('message-input') as HTMLTextAreaElement | null;
            if (typed && typed.value.trim() === goal.value.trim()) typed.value = '';
            if (box.isConnected) closeDialog();
            if (await reopen(id)) switchTab(id);
            await openTeam(id);
            if (problem) showToast({ message: problem, type: 'error' });
        } catch (err) {
            next.disabled = false;
            say(plainError(err), 'bad');
            if (!box.isConnected) showToast({ message: plainError(err), type: 'error' });
        }
    });
}
