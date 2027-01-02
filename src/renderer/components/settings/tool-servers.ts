/** Settings: the user's one list of tool servers, and the secrets that it names. The form is in `tool-server-dialog.ts`. */
import type { ToolOverview, ToolSecret, ToolServerForm, ToolServerSummary } from '../../../shared/types/tools.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { showToolServerDialog } from '../tool-server-dialog.js';
import { addListRow, addRowButton } from './rows.js';

const ADD_BUTTON = 'btn-add-tool-server';
const OPEN_CHATS = 'A chat that is open keeps what it has.';

export const renderToolServers = () => renderSection({
    title: 'Tool servers',
    subtitle: 'One list (MCP) for every agent that takes its tools from DRAM. It is a plain file, so you can copy it or share it.',
    content: `
        ${renderActionButton({ id: ADD_BUTTON, label: 'Add a server', description: 'A program on this computer, or a web address. DRAM asks you before the first chat uses it.', actionLabel: 'Add...' })}
        ${renderActionButton({ id: 'btn-open-tool-file', label: 'Your list', description: '<span id="tool-file">Not known yet</span>', actionLabel: 'Open the file' })}
        <div id="tool-server-list" class="worktree-list"></div>
    `
});

/** What the list says about a server. */
export function stateText({ state, why }: Pick<ToolServerSummary, 'state' | 'why'>): string {
    switch (state) {
        case 'approved': return 'Every new chat gets it';
        case 'new': return 'DRAM asks you before the first chat gets it';
        case 'changed': return 'Changed since you approved it, so DRAM asks you again';
        case 'off': return 'Turned off, so no new chat gets it';
        case 'unusable': return `Cannot be used: ${why ?? 'DRAM does not know why'}`;
    }
}

export function secretText({ isSaved, usedBy }: Pick<ToolSecret, 'isSaved' | 'usedBy'>): string {
    return `${isSaved ? 'Saved, encrypted' : 'Not saved. DRAM asks for it when a chat needs it'} · ${usedBy.length ? `Used by ${usedBy.join(', ')}` : 'No server in the list uses it'}`;
}

/** The list is drawn again, so the button that was pressed is gone. */
async function change(name: string, run: () => Promise<void>): Promise<void> {
    tests.delete(name);
    try {
        await run();
    } finally {
        await showToolServers();
        document.getElementById(ADD_BUTTON)?.focus();
    }
}

function edit(server: ToolServerForm | null, canKeepSecrets: boolean): void {
    showToolServerDialog(server, canKeepSecrets, async (name) => {
        if (server?.was) tests.delete(server.was);
        showToast({ message: `${name} is ${server ? 'changed' : 'added'}. ${OPEN_CHATS}`, type: 'success' });
        await showToolServers();
        document.getElementById(ADD_BUTTON)?.focus();
    });
}

async function startAdding(): Promise<void> {
    const { mistake, canKeepSecrets } = await window.dram.tools.list();
    if (mistake) throw new Error(`${mistake} Put it right in the file first.`);
    edit(null, canKeepSecrets);
}

async function askToRemove(name: string): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'danger', title: `Remove ${name}?`,
        message: `New chats do not get its tools any more. ${OPEN_CHATS}`,
        detail: 'Its entry goes out of your list. The program itself, and the secrets that DRAM keeps, stay on this computer. You can also turn it off, which keeps the entry.',
        confirmText: 'Remove', cancelText: 'Keep'
    });
    if (isSure) await change(name, () => window.dram.tools.remove(name));
}

/** What the last test of each server found. It is about the entry as it was then, so a change here takes it away. */
const tests = new Map<string, { isRunning: boolean; text: string }>();

export function testText(tools: string[]): string {
    if (tools.length === 0) return 'It works, but it has no tools.';
    return `It works. ${tools.length === 1 ? 'One tool' : `${tools.length} tools`}: ${tools.join(', ')}`;
}

async function runTest(name: string): Promise<void> {
    const test = { isRunning: true, text: 'DRAM is testing it. The first start of a program can take a minute.' };
    tests.set(name, test);
    await showToolServers();
    try {
        const tools = await window.dram.tools.test(name);
        test.text = tools ? testText(tools) : '';
    } catch (err) {
        test.text = plainError(err);
    }
    test.isRunning = false;
    if (!test.text && tests.get(name) === test) tests.delete(name);
    await showToolServers();
}

function addTest(row: HTMLElement, { name, can }: ToolServerSummary): void {
    const test = tests.get(name);
    if (test) {
        const line = add(row.firstElementChild as HTMLElement, 'span', 'saved-chat-about', test.text);
        line.setAttribute('role', 'status');
        line.title = test.text;
    }
    if (test?.isRunning) addRowButton(row, 'Stop the test', name, () => window.dram.tools.stopTest(name));
    else if (can.includes('test')) addRowButton(row, 'Test', name, () => runTest(name));
}

async function replaceSecret({ name, isSaved }: ToolSecret): Promise<void> {
    if (await window.dram.tools.replaceSecret(name)) showToast({ message: `${name} is ${isSaved ? 'replaced' : 'saved'}. ${OPEN_CHATS}`, type: 'success' });
    await showToolServers();
}

async function askToForget({ name, usedBy }: ToolSecret): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'danger', title: `Delete the secret ${name}?`,
        message: `${usedBy.length ? `DRAM asks for it again when a new chat needs ${usedBy.join(', ')}.` : 'No server in the list uses it.'} ${OPEN_CHATS}`,
        detail: 'The key itself still works where you got it. Turn it off there if someone else may have it.',
        confirmText: 'Delete', cancelText: 'Keep'
    });
    if (!isSure) return;
    try {
        await window.dram.tools.forgetSecret(name);
    } finally {
        await showToolServers();
    }
}

function draw(box: HTMLElement, { mistake, servers, secrets, canKeepSecrets }: ToolOverview): void {
    box.replaceChildren();
    if (mistake) add(box, 'p', 'saved-chat-about', mistake).setAttribute('role', 'alert');
    if (servers.length === 0 && !mistake) add(box, 'p', 'saved-chat-about', 'There are no tool servers yet.');
    if (servers.length > 0) {
        const list = add(box, 'ul', 'saved-chats-list');
        for (const server of servers) {
            const row = addListRow(list, server.name, [stateText(server), ...(server.place ? [server.place] : [])]);
            // These are the last good servers then, and not what the file says.
            if (mistake) continue;
            addTest(row, server);
            if (server.state === 'approved') addRowButton(row, 'Ask me again', server.name, () => change(server.name, () => window.dram.tools.askAgain(server.name)));
            if (server.can.includes('change')) addRowButton(row, 'Change...', server.name, async () => edit(await window.dram.tools.form(server.name), canKeepSecrets));
            if (server.can.includes('turn')) {
                const isOff = server.state === 'off';
                addRowButton(row, isOff ? 'Turn on' : 'Turn off', server.name, () => change(server.name, () => window.dram.tools.turn(server.name, isOff)));
            }
            if (server.can.includes('remove')) addRowButton(row, 'Remove', server.name, () => askToRemove(server.name));
        }
    }
    if (secrets.length === 0) return;
    add(box, 'p', 'saved-chat-title', 'Secrets');
    if (!canKeepSecrets) add(box, 'p', 'saved-chat-about', 'This computer cannot encrypt now, so DRAM keeps no secrets.');
    const list = add(box, 'ul', 'saved-chats-list');
    for (const secret of secrets) {
        const row = addListRow(list, secret.name, [secretText(secret)]);
        if (canKeepSecrets) addRowButton(row, secret.isSaved ? 'Replace' : 'Save it now', secret.name, () => replaceSecret(secret));
        if (secret.isSaved) addRowButton(row, 'Delete', secret.name, () => askToForget(secret));
    }
}

let drawn = '';

async function showToolServers(): Promise<void> {
    const box = document.getElementById('tool-server-list');
    const file = document.getElementById('tool-file');
    if (!box) return;
    try {
        const overview = await window.dram.tools.list();
        if (file) file.textContent = overview.file;
        // The same again would take away the button that the user is about to press.
        const now = JSON.stringify([overview, [...tests]]);
        if (now !== drawn || !box.hasChildNodes()) draw(box, overview);
        drawn = now;
    } catch (err) {
        drawn = '';
        box.textContent = plainError(err);
    }
}

export function setupToolServers(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const showError = (err: unknown) => { showToast({ message: plainError(err), type: 'error' }); };
    on(document.getElementById(ADD_BUTTON), 'click', () => startAdding().catch(showError));
    on(document.getElementById('btn-open-tool-file'), 'click', () => {
        // The user may change any server there.
        tests.clear();
        window.dram.tools.openFile().catch(showError);
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void showToolServers(); });
    // The user comes back from the editor in which they changed the file.
    on(window, 'focus', () => { if (document.getElementById('tool-server-list')?.offsetParent) void showToolServers(); });
}
