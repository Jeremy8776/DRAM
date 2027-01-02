/**
 * Goes back to a point of a chat and asks something else from there, in a new chat.
 *
 * Invariants:
 * - The agent gets exactly what is on screen: what it is told first, and then what the user asks.
 * - The first chat and the files stay as they are. The dialog says so, because going back in a chat looks like an undo.
 */
import { branchText } from '../../shared/chat-turns.js';
import { withImageWords } from '../../shared/image-words.js';
import { plainError } from '../modules/agent-text.js';
import { engineIdOf } from '../modules/chat-engines.js';
import { reopen } from '../modules/chats.js';
import { checkOf } from '../modules/checks.js';
import { agentRemark, imageRemark } from '../modules/handover-text.js';
import { getActiveModelUploadPolicy } from '../modules/model-capabilities.js';
import { sendText } from '../modules/send-text.js';
import { switchTab } from '../modules/tabs.js';
import { isWaiting } from '../modules/turns.js';
import { NO_SANDBOX, NOT_IN_COPY, withCopyWords } from '../modules/worktree-text.js';
import { closeDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { addField, addOption, createFormDialog } from './form-dialog.js';
import { findAgents } from './handover-dialog.js';
import { addImageField } from './handover-images.js';

const ABOUT = 'A new chat opens and knows what was said up to this point. This chat stays as it is, and so do the files: what later turns changed is still there. "Changes" can undo a turn.';

function addTick(form: HTMLElement, label: string, note: string, isOn: boolean): { field: HTMLElement; box: HTMLInputElement } {
    const field = add(form, 'label', 'handover-kind');
    const box = add(field, 'input', '') as HTMLInputElement;
    Object.assign(box, { type: 'checkbox', checked: isOn });
    const words = add(field, 'span', 'handover-kind-words');
    add(words, 'span', 'handover-kind-name', label);
    add(words, 'span', 'agents-note', note);
    return { field, box };
}

/** `at` is the number of turns that the new chat goes on from. */
export async function showBranch(chatId: string, at: number): Promise<void> {
    if (isWaiting(chatId)) {
        showToast({ message: 'Wait for the answer, or stop it first.', type: 'info' });
        return;
    }
    let found;
    try {
        found = await Promise.all([window.dram.handover.build(chatId, 'branch', at), findAgents(), window.dram.chats.whyNoWorktree(chatId).catch(plainError)]);
    } catch (err) {
        showToast({ message: plainError(err), type: 'error' });
        return;
    }
    const [brief, agents, whyNoCopy] = found;
    const ownId = engineIdOf(chatId);
    const check = checkOf(chatId);
    const { box, form, open } = createFormDialog('Branch from here', ABOUT, { isKept: true });
    box.classList.add('handover-dialog');

    const request = addField<HTMLTextAreaElement>(form, 'textarea', 'What do you ask now?', '');
    request.classList.add('branch-request');
    request.value = brief.request ?? '';
    const agent = addField<HTMLSelectElement>(form, 'select', 'Agent', '');
    for (const each of agents) addOption(agent, each.id, `${each.name}${agentRemark(each, ownId, 'branch')}`);
    agent.value = (agents.find(({ id }) => id === ownId) ?? agents[0])?.id ?? '';
    const copy = addTick(form, 'Work in a separate copy of the project', whyNoCopy || `The two chats then cannot change each other's files. ${NOT_IN_COPY} ${NO_SANDBOX}`, false);
    copy.box.disabled = whyNoCopy !== null;
    const takeCheck = addTick(form, 'Take the "Done when" check along', `DRAM then runs this after each turn that changes a file: ${check?.command}`, true);
    const images = addImageField(form, () => fitWords());

    const first = add(form, 'details', 'handover-left-out') as HTMLDetailsElement;
    first.hidden = !brief.text;
    add(first, 'summary', '', 'What the agent is told first');
    const told = addField<HTMLTextAreaElement>(first, 'textarea', '', 'The new agent gets exactly this text, and then what you ask. Change what you like.');
    told.classList.add('handover-text');
    told.setAttribute('aria-label', 'What the agent is told first');
    told.spellcheck = false;
    told.value = brief.text;
    if (brief.leftOut.length > 0) {
        add(first, 'p', 'agents-note', 'Left out:');
        const list = add(first, 'ul', '');
        for (const each of brief.leftOut) add(list, 'li', '', each);
    }
    images.show(brief.images);

    const chosen = () => agents.find(({ id }) => id === agent.value);
    const isInCopy = () => copy.box.checked && Boolean(chosen()?.usesFolder);
    const fitWords = () => { told.value = withImageWords(withCopyWords(told.value, isInCopy()), brief.images.length, images.chosen().length); };
    const showAgent = async () => {
        const now = chosen();
        copy.field.hidden = !now?.usesFolder;
        takeCheck.field.hidden = !check?.isOn || !now?.usesFolder;
        images.remark(now ? imageRemark(now, null) : null);
        fitWords();
        if (!now?.usesDramModel) return;
        const model = await getActiveModelUploadPolicy(null);
        if (chosen() === now) images.remark(imageRemark(now, model));
    };
    const drawAgent = () => { showAgent().catch((err) => console.error('[Branch] Could not tell if the model reads images:', plainError(err))); };
    if (brief.text) copy.box.addEventListener('change', fitWords);
    agent.addEventListener('change', drawAgent);
    drawAgent();

    const { next, say } = open('Open and send', request, () => { });
    request.setSelectionRange(request.value.length, request.value.length);
    next.disabled = agents.length === 0;
    if (agents.length === 0) say('No agent is ready. Add one under Agent, above the chat.', 'bad');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (next.disabled) return;
        const asked = request.value;
        if (!asked.trim()) return say('Write what you ask first.', 'bad');
        const before = told.value;
        const pictures = images.chosen();
        const fields = [...form.querySelectorAll<HTMLInputElement>('input, select, textarea, button')].filter(({ disabled }) => !disabled);
        for (const field of fields) field.disabled = true;
        say(`${isInCopy() ? 'Making the separate copy, and starting' : 'Starting'} ${chosen()?.name}.`);
        try {
            const id = await window.dram.handover.start(chatId, 'branch', agent.value, {
                inNewWorktree: isInCopy(), withImages: pictures.length > 0, withCheck: !takeCheck.field.hidden && takeCheck.box.checked, at, request: asked
            });
            // Closed in the meantime, so the user does not want it any more.
            if (!box.isConnected) return void window.dram.chats.remove(id);
            await reopen(id);
            closeDialog();
            switchTab(id);
            const isTold = before.trim() !== '';
            sendText(id, branchText(before, asked), isTold ? 'brief' : undefined, { images: pictures, ...(isTold ? { asked } : {}) });
        } catch (err) {
            for (const field of fields) field.disabled = false;
            say(plainError(err), 'bad');
        }
    });
}
