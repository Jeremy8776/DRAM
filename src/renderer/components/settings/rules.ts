/** Settings: the user's own rules, which every agent gets. The text itself is changed in the user's editor. */
import type { RulesOverview } from '../../../shared/types/brain.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';

const BOX = 'rules-state';

export const renderRules = () => renderSection({
    title: 'Your rules',
    subtitle: 'How you want every agent to work, written once in plain words. A project keeps its own rules in its AGENTS.md, and they come first.',
    content: `
        ${renderActionButton({ id: 'btn-open-rules', label: 'Your file', description: '<span id="rules-file">Not known yet</span>', actionLabel: 'Open the file' })}
        <div id="${BOX}" class="worktree-list" role="status"></div>
    `
});

/** What the page says about the rules, one line each. */
export function rulesLines({ size, mistake, others }: Pick<RulesOverview, 'size' | 'mistake' | 'others'>): string[] {
    if (mistake) return [mistake];
    if (!size) return ['You have no rules yet. Open the file, write them below the note, and save.'];
    return [
        `Every new chat gets them: ${size === 1 ? 'one character' : `${size} characters`}. A chat that is open keeps the rules that it began with. A model server gets them as they are now with each message.`,
        ...(others.length ? [`Not from DRAM: ${others.join(', ')}.`] : [])
    ];
}

async function show(): Promise<void> {
    const box = document.getElementById(BOX);
    if (!box) return;
    try {
        const rules = await window.dram.brain.rules();
        document.getElementById('rules-file')!.textContent = rules.file;
        box.replaceChildren();
        for (const line of rulesLines(rules)) add(box, 'p', 'saved-chat-about', line);
    } catch (err) {
        box.textContent = plainError(err);
    }
}

export function setupRules(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(document.getElementById('btn-open-rules'), 'click', () => {
        window.dram.brain.openRules().then(show).catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void show(); });
    // The user comes back from the editor in which they changed the file.
    on(window, 'focus', () => { if (document.getElementById(BOX)?.offsetParent) void show(); });
}
