/**
 * Workspace Settings Tab
 */
import { renderChatImages } from '../chat-images.js';
import { renderCopies } from '../copies.js';
import { renderWorktrees } from '../worktrees.js';
import { renderActionButton, renderInputWithAction, renderInput, renderSection } from '../../../modules/ui-components.js';

export function renderWorkspaceTab() {
    const environmentContent = `
        ${renderInputWithAction({
        id: 'setting-workspace-path',
        label: 'Folder',
        description: 'A new chat works here, unless you choose another folder for it. An engine can keep files of its own here too.',
        placeholder: '[Documents]/DRAM or /home/user/DRAM',
        actionId: 'btn-browse-workspace',
        actionLabel: 'Browse'
    })}
        ${renderActionButton({ id: 'btn-open-workspace', label: 'Files', description: 'Shows the folder in the file window of your computer.', actionLabel: 'Open the folder' })}
    `;

    const sessionContent = `
        ${renderInput({
        id: 'setting-session-key',
        label: 'Main Session Key',
        description: 'Primary persistent identifier for conversation history.',
        placeholder: 'main'
    })}
    `;

    return `
        <div id="tab-workspace" class="settings-tab-content">
            ${renderSection({
        title: 'Your folder',
        subtitle: 'Where new chats work.',
        content: environmentContent
    })}
            ${renderCopies()}
            ${renderWorktrees()}
            ${renderChatImages()}
            ${renderSection({
        title: 'Session Matrix',
        subtitle: 'Manage identity isolation and history persistent.',
        content: sessionContent
    })}
        </div>
    `;
}




