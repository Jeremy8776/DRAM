/** Settings, Models: the plain model servers that the user added. Adding and changing is in `model-server-dialog.ts`. */
import type { ModelServerList, ModelServerSummary } from '../../../shared/types/model-servers.js';
import { plainError } from '../../modules/agent-text.js';
import { refreshEngines } from '../../modules/chats.js';
import { forgetInfo } from '../../modules/session-info.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { showModelServerDialog } from '../model-server-dialog.js';
import { addListRow, addRowButton } from './rows.js';

const ADD_BUTTON = 'btn-add-model-server';

export const renderModelServers = () => renderSection({
    title: 'Model servers',
    subtitle: 'Chat with a model directly, without an agent. It can answer, but it has no tools and cannot change files.',
    content: `
        ${renderActionButton({ id: ADD_BUTTON, label: 'Add a server', description: 'Any server with the OpenAI chat API, on this computer or on the web.', actionLabel: 'Add...' })}
        <div id="model-server-list" class="worktree-list"></div>
    `
});

export const serverText = ({ model, hasKey, isDefault }: Pick<ModelServerSummary, 'model' | 'hasKey' | 'isDefault'>): string => [
    model, hasKey ? 'Key saved, encrypted' : 'No key', ...(isDefault ? ['New chats use it'] : [])
].join(' · ');

/** Another name or model must show at once, in the open chats too. */
async function showChange(id: string): Promise<void> {
    forgetInfo(id);
    await Promise.all([refreshEngines(), showModelServers()]);
}

function edit(server: ModelServerSummary | null, canKeepKeys: boolean): void {
    showModelServerDialog(server, canKeepKeys, async (id, name) => {
        showToast({ message: server ? `${name} is changed.` : `${name} is added. Press "Agent" above a new chat to use it.`, type: 'success' });
        await showChange(id);
        document.getElementById(ADD_BUTTON)?.focus();
    });
}

async function askToRemove({ id, name, hasKey }: ModelServerSummary): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'danger', title: `Remove ${name}?`,
        message: `Your chats with it stay, and you can read them, but they cannot go on.${hasKey ? ' Its key is deleted from this computer.' : ''}`,
        detail: 'DRAM changes nothing on the server itself.',
        confirmText: 'Remove', cancelText: 'Keep'
    });
    if (!isSure) return;
    try {
        await window.dram.modelServers.remove(id);
    } finally {
        await showChange(id);
    }
}

function draw(box: HTMLElement, { servers, canKeepKeys }: ModelServerList): void {
    box.replaceChildren();
    if (!canKeepKeys) add(box, 'p', 'saved-chat-about', 'This computer cannot encrypt now, so DRAM keeps no keys. A server without a key still works.');
    if (servers.length === 0) {
        add(box, 'p', 'saved-chat-about', 'There are no model servers yet.');
        return;
    }
    const list = add(box, 'ul', 'saved-chats-list');
    for (const server of servers) {
        const row = addListRow(list, server.name, [serverText(server), server.address]);
        addRowButton(row, 'Change...', server.name, async () => edit(server, canKeepKeys));
        // DRAM always needs one for new chats.
        if (!server.isDefault) addRowButton(row, 'Remove', server.name, () => askToRemove(server));
    }
}

async function showModelServers(): Promise<void> {
    const box = document.getElementById('model-server-list');
    if (!box) return;
    try {
        draw(box, await window.dram.modelServers.list());
    } catch (err) {
        box.textContent = plainError(err);
    }
}

export function setupModelServers(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(document.getElementById(ADD_BUTTON), 'click', () => {
        window.dram.modelServers.list().then(({ canKeepKeys }) => edit(null, canKeepKeys)).catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'model') void showModelServers(); });
}
