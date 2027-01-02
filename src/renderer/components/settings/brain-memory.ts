/** Settings: what every agent should remember. The text itself is changed in the user's editor. */
import type { MemoryOverview } from '../../../shared/types/brain.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection, renderSwitch } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { askMemoryLine } from '../memory-dialog.js';

const BOX = 'memory-state';
const SWITCH = 'setting-memory-suggestions';

export const renderMemory = () => renderSection({
    title: 'Your memory',
    subtitle: 'What every agent should remember about you and your work. It is one file, and nothing gets in without you.',
    content: `
        ${renderActionButton({ id: 'btn-open-memory', label: 'Your file', description: '<span id="memory-file">Not known yet</span>', actionLabel: 'Open the file' })}
        ${renderActionButton({ id: 'btn-add-memory', label: 'New line', description: 'Adds one line at the end of the file.', actionLabel: 'Add a line' })}
        ${renderSwitch({ id: SWITCH, label: 'Agents may propose lines', description: 'A proposal is shown below the reply. It is kept only when you press Add. Counts for new chats.', checked: true })}
        <div id="${BOX}" class="worktree-list" role="status"></div>
    `
});

/** What the page says about the memory, one line each. */
export function memoryLines({ size, mistake, others }: Pick<MemoryOverview, 'size' | 'mistake' | 'others'>): string[] {
    if (mistake) return [mistake];
    return [
        size ? `Every new chat gets it: ${size === 1 ? 'one character' : `${size} characters`}. A model server gets it as it is now with each message.` : 'Your memory is empty.',
        ...(others.length ? [`Not from DRAM: ${others.join(', ')}.`] : [])
    ];
}

async function show(): Promise<void> {
    const box = document.getElementById(BOX);
    if (!box) return;
    try {
        const memory = await window.dram.brain.memory();
        document.getElementById('memory-file')!.textContent = memory.file;
        (document.getElementById(SWITCH) as HTMLInputElement).checked = memory.canSuggest;
        box.replaceChildren();
        for (const line of memoryLines(memory)) add(box, 'p', 'saved-chat-about', line);
    } catch (err) {
        box.textContent = plainError(err);
    }
}

export function setupMemory(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const press = (id: string, event: string, run: (target: any) => unknown) => on(document.getElementById(id), event, async ({ currentTarget }) => {
        try {
            await run(currentTarget);
        } catch (err) {
            showToast({ message: plainError(err), type: 'error' });
        }
        await show();
    });
    press('btn-open-memory', 'click', () => window.dram.brain.openMemory());
    press('btn-add-memory', 'click', () => askMemoryLine(() => void show()));
    press(SWITCH, 'change', ({ checked }) => window.dram.brain.letSuggest(checked));
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void show(); });
    // The user comes back from the editor in which they changed the file.
    on(window, 'focus', () => { if (document.getElementById(BOX)?.offsetParent) void show(); });
}
