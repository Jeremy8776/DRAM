/**
 * Where the user adds or changes a tool server. Main writes it to the user's own file.
 *
 * Invariants:
 * - A key that is in the file as plain text is not shown. It stays as it is until the user types another one.
 * - Closing the dialog empties the fields that held a key.
 */
import { looksSecret } from '../../shared/secret-words.js';
import type { ToolServerForm, ToolValue } from '../../shared/types/tools.js';
import { plainError } from '../modules/agent-text.js';
import { closeDialog } from './dialog-state.js';
import { add } from './dialog-utils.js';
import { addField, addInput, addOption, createFormDialog, setUpInput } from './form-dialog.js';

const ABOUT = 'DRAM writes it to your list, which is a plain file. It asks you before the first chat uses the server, and again after each change.';
const NEW: ToolServerForm = { was: null, print: '', name: '', transport: 'local', command: '', args: [], url: '', values: [] };

/** One argument on each line. Spaces stay, because they can be part of a path. */
export const readLines = (text: string): string[] => text.split(/\r?\n/).filter((line) => line !== '');

export interface ValueRow {
    name: string;
    value: string;
    /** The user wants it encrypted. */
    isSecret: boolean;
    /** The file has a key as plain text here. */
    isHidden: boolean;
}

/** Rows without a name and a value are left out. */
export const readRows = (rows: ValueRow[]): ToolValue[] => rows.filter(({ name, value }) => name.trim() || value).map(({ name, value, isSecret, isHidden }) => {
    if (isHidden && !value) return { name, value: '', kind: 'hidden' };
    return { name: name.trim(), value, kind: isSecret && value ? 'secret' : 'plain' };
});

interface RowView {
    row: HTMLElement;
    read(): ValueRow;
    empty(): void;
}

function addRow(list: HTMLElement, { name, value, kind }: ToolValue, canKeepSecrets: boolean, onRemove: () => void): RowView {
    const isHidden = kind === 'hidden';
    const row = add(list, 'div', 'tool-value');
    const nameField = setUpInput(add(row, 'input', 'mono-input') as HTMLInputElement, name, 'NAME');
    nameField.setAttribute('aria-label', 'Name');
    // The value in the file is found by its name.
    nameField.readOnly = isHidden;
    const valueField = setUpInput(add(row, 'input', 'mono-input') as HTMLInputElement, value, isHidden ? 'In the file, not shown' : 'Value');
    valueField.setAttribute('aria-label', 'Value');
    const remove = add(row, 'button', 'dialog-choice-button no', 'Remove') as HTMLButtonElement;
    remove.type = 'button';
    remove.addEventListener('click', onRemove);
    const label = add(row, 'label', 'handover-kind');
    const secret = add(label, 'input', '') as HTMLInputElement;
    secret.type = 'checkbox';
    secret.disabled = !canKeepSecrets;
    add(label, 'span', 'agents-note', canKeepSecrets ? 'Keep it encrypted' : 'This computer cannot encrypt now');

    const show = () => { valueField.type = secret.checked ? 'password' : 'text'; };
    /** A name that sounds like a key ticks the box, until the user decides. A value that names a secret is no key. */
    let isDecided = false;
    const guess = () => {
        if (!isDecided && canKeepSecrets) secret.checked = looksSecret(nameField.value) && !valueField.value.includes('${secret:');
        show();
    };
    secret.addEventListener('change', () => { isDecided = true; show(); });
    nameField.addEventListener('input', guess);
    valueField.addEventListener('input', guess);
    guess();
    return {
        row,
        read: () => ({ name: nameField.value, value: valueField.value, isSecret: secret.checked, isHidden }),
        empty: () => { valueField.value = ''; }
    };
}

/** `server` is null for a new one. `onSaved` gets the name. */
export function showToolServerDialog(server: ToolServerForm | null, canKeepSecrets: boolean, onSaved: (name: string) => Promise<void>): void {
    const before = server ?? NEW;
    const { box, form, open } = createFormDialog(server ? `Change ${before.name}` : 'Add a tool server', ABOUT);
    const name = addInput(form, 'Name', '', before.name, 'files');
    name.required = true;
    const kind = addField<HTMLSelectElement>(form, 'select', 'Kind', '');
    addOption(kind, 'local', 'A program on this computer');
    addOption(kind, 'http', 'A web address (HTTP)');
    addOption(kind, 'sse', 'A web address (SSE, the older way)');
    kind.value = before.transport;

    const local = add(form, 'div', 'agents-form');
    const command = addInput(local, 'Program', 'Its name or full path, without arguments.', before.command, 'npx');
    const args = addField<HTMLTextAreaElement>(local, 'textarea', 'Arguments', 'One on each line, exactly as the program should get them. Do not put keys here, because other programs can read them.');
    Object.assign(args, { value: before.args.join('\n'), spellcheck: false });
    const web = add(form, 'div', 'agents-form');
    const url = addInput(web, 'Address', 'Do not put a key in it. A key goes in a header.', before.url, 'https://tools.example.com/mcp');

    const valuesBox = add(form, 'div', 'agents-field');
    const heading = add(valuesBox, 'span', 'agents-heading');
    const list = add(valuesBox, 'div', 'agents-form');
    const more = add(valuesBox, 'button', 'agents-link') as HTMLButtonElement;
    more.type = 'button';
    let rows: RowView[] = [];
    const addValue = (value: ToolValue): RowView => {
        const view = addRow(list, value, canKeepSecrets, () => {
            rows = rows.filter((each) => each !== view);
            view.row.remove();
            more.focus();
        });
        rows.push(view);
        return view;
    };
    before.values.forEach(addValue);
    more.addEventListener('click', () => addValue({ name: '', value: '', kind: 'plain' }).row.querySelector('input')?.focus());

    const showKind = () => {
        const isLocal = kind.value === 'local';
        local.hidden = !isLocal;
        web.hidden = isLocal;
        command.required = isLocal;
        url.required = !isLocal;
        heading.textContent = isLocal ? 'Environment variables' : 'Headers';
        more.textContent = isLocal ? 'Add a variable' : 'Add a header';
    };
    kind.addEventListener('change', showKind);
    showKind();

    const { next, say } = open('Save', name, () => rows.forEach((row) => row.empty()));
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (next.disabled) return;
        next.disabled = true;
        say('');
        const isLocal = kind.value === 'local';
        try {
            await window.dram.tools.save({
                was: before.was, print: before.print, name: name.value, transport: kind.value as ToolServerForm['transport'],
                command: isLocal ? command.value : '', args: isLocal ? readLines(args.value) : [], url: isLocal ? '' : url.value,
                values: readRows(rows.map((row) => row.read()))
            });
        } catch (err) {
            say(plainError(err), 'bad');
            return;
        } finally {
            next.disabled = false;
        }
        if (box.isConnected) closeDialog();
        await onSaved(name.value.trim());
    });
}
