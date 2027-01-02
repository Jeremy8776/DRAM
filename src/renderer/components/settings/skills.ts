/** Settings: the user's skills, which every agent hears of. The page with an engine's own skills is `tabs/skills.ts`. */
import type { SkillEntry, SkillOverview } from '../../../shared/types/brain.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection, renderSwitch } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { addListRow, addRowButton } from './rows.js';

const BOX = 'shared-skill-list';
const SWITCH = 'setting-skill-suggestions';

export const renderSkills = () => renderSection({
    title: 'Your skills',
    subtitle: 'A skill says how to do one kind of work. Every agent that can read files hears of them, and reads one when a task needs it.',
    content: `
        ${renderActionButton({ id: 'btn-skill-folder', label: 'Your folder', description: '<span id="shared-skill-folder">Not known yet</span>', actionLabel: 'Open the folder' })}
        ${renderActionButton({ id: 'btn-skill-new', label: 'New skill', description: 'Makes a small example and opens it. Change it and save.', actionLabel: 'Make one' })}
        ${renderSwitch({ id: SWITCH, label: 'Agents may propose skills', description: 'A proposal is shown below the reply, after a piece of work. You read it, and it is kept only when you save it. Counts for new chats.', checked: true })}
        <div id="${BOX}" class="worktree-list"></div>
    `
});

/** What the list says about a skill, one line each. */
export function skillLines({ description, state, why }: Pick<SkillEntry, 'description' | 'state' | 'why'>): string[] {
    const now = state === 'off' ? 'Turned off, so no new chat hears of it' : state === 'unusable' ? `Cannot be used: ${why}` : '';
    return [description, now].filter(Boolean);
}

/** What the page says above the list. */
export function skillsText({ skills, leftOut, others, folders }: SkillOverview): string[] {
    const on = skills.filter(({ state }) => state === 'on').length;
    return [
        ...(folders.length > 1 ? [`DRAM also looks in ${folders.slice(1).join(', ')}.`] : []),
        skills.length ? `${on} of ${skills.length} ${skills.length === 1 ? 'skill is' : 'skills are'} on. A change counts for new chats.` : 'You have no skills yet.',
        ...(leftOut ? [`The list is too long, so agents do not hear of the last ${leftOut}. Turn off some that you do not need.`] : []),
        ...(others.length && skills.length ? [`Not from DRAM: ${others.join(', ')}.`] : [])
    ];
}

/** `turned` is the skill whose button was pressed. Someone who uses the keyboard stays there. */
function draw(box: HTMLElement, overview: SkillOverview, turned?: string): void {
    document.getElementById('shared-skill-folder')!.textContent = overview.folders[0];
    box.replaceChildren();
    for (const line of skillsText(overview)) add(box, 'p', 'saved-chat-about', line);
    if (!overview.skills.length) return;
    const list = add(box, 'ul', 'saved-chats-list');
    for (const skill of overview.skills) {
        const { id, name, state } = skill;
        const row = addListRow(list, name, skillLines(skill));
        addRowButton(row, 'Open the file', name, () => window.dram.brain.openSkill(id));
        addRowButton(row, state === 'off' ? 'Turn on' : 'Turn off', name, async () => {
            await window.dram.brain.turnSkill(id, state === 'off');
            await show(id);
        });
        if (turned === id) (row.lastElementChild as HTMLElement).focus();
    }
}

let drawn = '';

async function show(turned?: string): Promise<void> {
    const box = document.getElementById(BOX);
    if (!box) return;
    try {
        const overview = await window.dram.brain.skills();
        (document.getElementById(SWITCH) as HTMLInputElement).checked = overview.canSuggest;
        // The same again would take away the button that the user is about to press.
        const now = JSON.stringify(overview);
        if (now !== drawn || !box.hasChildNodes()) draw(box, overview, turned);
        drawn = now;
    } catch (err) {
        drawn = '';
        box.textContent = plainError(err);
    }
}

export function setupSkills(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const press = (id: string, run: () => Promise<void>) => on(document.getElementById(id), 'click', () => {
        run().then(() => show()).catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
    press('btn-skill-folder', () => window.dram.brain.openSkills());
    press('btn-skill-new', () => window.dram.brain.makeSkill());
    on(document.getElementById(SWITCH), 'change', ({ currentTarget }) => {
        window.dram.brain.letSuggestSkills(currentTarget.checked).catch((err) => { showToast({ message: plainError(err), type: 'error' }); }).finally(() => show());
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'brain') void show(); });
    // The user comes back from the editor in which they changed a skill.
    on(window, 'focus', () => { if (document.getElementById(BOX)?.offsetParent) void show(); });
}
