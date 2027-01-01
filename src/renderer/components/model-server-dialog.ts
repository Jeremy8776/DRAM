/**
 * Where the user adds or changes a plain model server. First DRAM asks the server for its models, then the
 * user picks one and saves.
 *
 * Invariants:
 * - What is saved is what answered: any change to the form takes the list of models away again.
 * - The key is in its field only, and the field is empty when the dialog opens. DRAM never shows a saved key.
 */
import type { ModelServerLook, ModelServerSummary } from '../../shared/types/model-servers.js';
import { plainError } from '../modules/agent-text.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

const ABOUT = 'For a server with the OpenAI chat API, such as Ollama, LM Studio, llama.cpp or vLLM. DRAM asks it only for its list of models. No prompt is sent.';

/** What the user should know before saving. */
export function lookNotes({ address, isKeyExposed, isMoved }: Pick<ModelServerLook, 'address' | 'isKeyExposed' | 'isMoved'>): string[] {
    return [
        ...(isKeyExposed ? [`The address starts with http, so others on the network could read your key and your chats on the way to ${address}. Use https if the server has it.`] : []),
        ...(isMoved ? ['This is another address. Your chats with this server go on there, and it gets what was said in them before.'] : [])
    ];
}

/** The model to show first: the one in use, or else a clear choice for the user to make. */
export const firstModel = ({ model, models }: Pick<ModelServerLook, 'model' | 'models'>): string => model ?? (models.length === 1 ? models[0] : '');

function addField<Field extends HTMLElement>(form: HTMLElement, tag: string, label: string, note: string): Field {
    const box = add(form, 'label', 'agents-field');
    add(box, 'span', 'agents-heading', label);
    const field = add(box, tag, 'mono-input') as Field;
    if (note) add(box, 'span', 'agents-note', note);
    return field;
}

function addInput(form: HTMLElement, label: string, note: string, value: string, placeholder: string): HTMLInputElement {
    const field = addField<HTMLInputElement>(form, 'input', label, note);
    Object.assign(field, { type: 'text', autocomplete: 'off', spellcheck: false, value, placeholder });
    return field;
}

function addKeptKey(form: HTMLElement): HTMLInputElement {
    const row = add(form, 'label', 'handover-kind');
    const keeps = add(row, 'input', '') as HTMLInputElement;
    Object.assign(keeps, { type: 'checkbox', checked: true });
    const words = add(row, 'span', 'handover-kind-words');
    add(words, 'span', 'handover-kind-name', 'Use the saved key');
    add(words, 'span', 'agents-note', 'Untick it to delete the saved key, or type another one above.');
    return keeps;
}

/** `server` is null for a new one. `onSaved` gets the id and the name. */
export function showModelServerDialog(server: ModelServerSummary | null, canKeepKeys: boolean, onSaved: (id: string, name: string) => Promise<void>): void {
    closeDialog();
    const title = server ? `Change ${server.name}` : 'Add a model server';
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    add(box, 'h3', 'dialog-choice-title', title);
    add(box, 'p', 'dialog-choice-message', ABOUT);

    const form = add(box, 'form', 'agents-form') as HTMLFormElement;
    const address = addInput(form, 'Address', '', server?.address ?? '', 'http://localhost:1234');
    const name = addInput(form, 'Name', 'Optional. What DRAM calls it.', server?.name ?? '', 'My models');
    const key = addInput(form, 'Key', canKeepKeys ? 'Only if the server asks for one. DRAM keeps it encrypted on this computer, and sends it only to this address.' : 'This computer cannot encrypt now, so DRAM keeps no keys.', '', '');
    key.type = 'password';
    key.disabled = !canKeepKeys;
    const keeps = server?.hasKey ? addKeptKey(form) : null;
    const found = add(form, 'div', 'agents-form');
    const status = add(form, 'p', 'agents-status');
    status.setAttribute('role', 'status');
    const buttons = add(form, 'div', 'dialog-choice-buttons');
    const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', closeDialog);
    const next = add(buttons, 'button', 'dialog-choice-button yes', 'Find models') as HTMLButtonElement;
    next.type = 'submit';

    let model: HTMLSelectElement | null = null;
    /** Goes up with each change, so an answer about an older form is dropped. */
    let version = 0;
    const say = (text: string, tone: '' | 'bad' = '') => {
        status.textContent = text;
        status.dataset.tone = tone;
    };
    const startAgain = () => {
        version++;
        model = null;
        found.replaceChildren();
        next.textContent = 'Find models';
        next.disabled = false;
        say('');
    };
    for (const field of [address, name, key]) field.addEventListener('input', startAgain);
    key.addEventListener('input', () => { if (keeps) keeps.checked = key.value === ''; });
    keeps?.addEventListener('change', () => {
        if (keeps.checked) key.value = '';
        startAgain();
    });

    const showModels = (look: ModelServerLook) => {
        for (const note of lookNotes(look)) add(found, 'p', 'agents-warning', note);
        model = addField<HTMLSelectElement>(found, 'select', 'Model', `${look.address} has ${look.models.length === 1 ? 'one model' : `${look.models.length} models`}. Pick one that can chat.`);
        const first = firstModel(look);
        if (!first) (add(model, 'option', '', 'Choose a model') as HTMLOptionElement).value = '';
        for (const id of look.models) (add(model, 'option', '', id) as HTMLOptionElement).value = id;
        model.value = first;
        model.required = true;
        next.textContent = 'Save';
        say('');
        model.focus();
    };
    const look = async () => {
        const asked = version;
        next.disabled = true;
        say('Asking the server for its models.');
        try {
            const answer = await window.dram.modelServers.look({ id: server?.id ?? null, name: name.value, address: address.value, key: key.value, keepsKey: keeps?.checked ?? false });
            if (asked === version) showModels(answer);
        } catch (err) {
            if (asked === version) say(plainError(err), 'bad');
        } finally {
            if (asked === version) next.disabled = false;
        }
    };
    const save = async (chosen: string) => {
        for (const field of [address, name, key, keeps, model, next]) if (field) field.disabled = true;
        try {
            const id = await window.dram.modelServers.save(chosen);
            key.value = '';
            if (box.isConnected) closeDialog();
            await onSaved(id, name.value.trim() || 'The server');
        } catch (err) {
            for (const field of [address, name, keeps]) if (field) field.disabled = false;
            key.disabled = !canKeepKeys;
            startAgain();
            say(plainError(err), 'bad');
        }
    };
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        void (model ? save(model.value) : look());
    });

    const opener = document.activeElement as HTMLElement | null;
    overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) closeDialog(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => {
        key.value = '';
        if (opener?.isConnected) opener.focus();
    } });
    document.body.appendChild(overlay);
    address.focus();
}
