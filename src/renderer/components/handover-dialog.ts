/**
 * Hands the work of a chat to a new chat: the user picks how, picks the agent, and reads and changes what it is told.
 *
 * Invariant: the new agent gets exactly the text and the images on screen.
 */
import { withImageWords } from '../../shared/image-words.js';
import type { Brief, HandoverKind } from '../../shared/types/handover.js';
import { plainError } from '../modules/agent-text.js';
import { engineIdOf, getEngines } from '../modules/chat-engines.js';
import { getDefaultFolder, listChats, reopen } from '../modules/chats.js';
import { checkOf } from '../modules/checks.js';
import { agentRemark, findingsText, imageRemark, KINDS, suggestAgent } from '../modules/handover-text.js';
import type { OfferedAgent } from '../modules/handover-text.js';
import { getActiveModelUploadPolicy } from '../modules/model-capabilities.js';
import { sendText } from '../modules/send-text.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { NO_SANDBOX, withCopyWords } from '../modules/worktree-text.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { addImageField } from './handover-images.js';
import { putInMessage } from './message-box.js';

const sessionOf = (chatId: string) => state.sessions.find(({ id }) => id === chatId);

/** The agents that are on this computer, with what each one can do. */
export async function findAgents(): Promise<OfferedAgent[]> {
    const [{ engines }] = await Promise.all([window.dram.gateway.getEngines(), listChats()]);
    const ready = new Set(engines.filter(({ isAvailable }) => isAvailable).map(({ id }) => id));
    return getEngines().filter(({ id }) => ready.has(id));
}

function drawAgents(select: HTMLSelectElement, agents: OfferedAgent[], ownId: string | null, kind: HandoverKind): void {
    const before = agents.find(({ id }) => id === select.value);
    const wanted = before && (kind !== 'review' || before.canReview) ? before.id : suggestAgent(agents, ownId, kind);
    select.replaceChildren();
    for (const each of agents) {
        const option = new Option(`${each.name}${agentRemark(each, ownId, kind)}`, each.id, false, each.id === wanted);
        option.disabled = kind === 'review' && !each.canReview;
        select.add(option);
    }
    if (!wanted) select.value = '';
}

export async function showHandover(chatId: string, first: HandoverKind = 'continue'): Promise<void> {
    const opener = document.activeElement as HTMLElement | null;
    const ownId = engineIdOf(chatId);
    const [agents, whyNoCopy] = await Promise.all([findAgents(), window.dram.chats.whyNoWorktree(chatId).catch(plainError)]);
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice handover-dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Hand over');
    add(box, 'h3', 'dialog-choice-title', 'Hand this work over');
    const intro = add(box, 'p', 'dialog-choice-message');

    const form = add(box, 'form', 'agents-form') as HTMLFormElement;
    const kinds = add(form, 'fieldset', 'handover-kinds');
    add(kinds, 'legend', 'agents-heading', 'What should the new agent do?');
    for (const { kind, label, about } of KINDS) {
        const choice = add(kinds, 'label', 'handover-kind');
        const radio = add(choice, 'input', '') as HTMLInputElement;
        Object.assign(radio, { type: 'radio', name: 'handover-kind', value: kind, checked: kind === first });
        const words = add(choice, 'span', 'handover-kind-words');
        add(words, 'span', 'handover-kind-name', label);
        add(words, 'span', 'agents-note', about);
    }
    const agentField = add(form, 'label', 'agents-field');
    add(agentField, 'span', 'agents-heading', 'Agent');
    const agent = add(agentField, 'select', 'mono-input') as HTMLSelectElement;
    const copyField = add(form, 'label', 'handover-kind');
    const copy = add(copyField, 'input', '') as HTMLInputElement;
    Object.assign(copy, { type: 'checkbox', checked: whyNoCopy === null, disabled: whyNoCopy !== null });
    const copyWords = add(copyField, 'span', 'handover-kind-words');
    add(copyWords, 'span', 'handover-kind-name', 'Work in a separate copy of the project');
    add(copyWords, 'span', 'agents-note', whyNoCopy ? `${whyNoCopy} The reviewer works in your own folder.`
        : `So an agent that edits without asking does not change your own folder. Files that git ignores, such as installed packages, are not in the copy, so the reviewer may not be able to run the tests. ${NO_SANDBOX}`);
    const check = checkOf(chatId);
    const checkField = add(form, 'label', 'handover-kind');
    const takeCheck = add(checkField, 'input', '') as HTMLInputElement;
    Object.assign(takeCheck, { type: 'checkbox', checked: true });
    const checkWords = add(checkField, 'span', 'handover-kind-words');
    add(checkWords, 'span', 'handover-kind-name', 'Take the "Done when" check along');
    add(checkWords, 'span', 'agents-note', `In the new chat too, DRAM then runs this after each turn that changes a file: ${check?.command}`);
    const textField = add(form, 'label', 'agents-field');
    add(textField, 'span', 'agents-heading', 'What it is told');
    const text = add(textField, 'textarea', 'mono-input handover-text') as HTMLTextAreaElement;
    text.spellcheck = false;
    add(textField, 'span', 'agents-note', 'The new agent gets exactly this text. Change what you like.');
    const images = addImageField(form, () => fitWords());
    const leftOut = add(form, 'details', 'handover-left-out') as HTMLDetailsElement;
    leftOut.open = true;
    const leftOutTitle = add(leftOut, 'summary', '');
    const leftOutList = add(leftOut, 'ul', '');
    const foot = add(form, 'div', 'handover-foot');
    const status = add(foot, 'p', 'agents-status');
    status.setAttribute('role', 'alert');

    const buttons = add(foot, 'div', 'dialog-choice-buttons');
    const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', closeDialog);
    const send = add(buttons, 'button', 'dialog-choice-button yes', 'Open and send') as HTMLButtonElement;
    send.type = 'submit';

    const say = (words: string, tone = '') => { status.textContent = words; status.dataset.tone = tone; };
    /** Each way keeps the user's changes while they look at another one. */
    const briefs = new Map<HandoverKind, Brief>();
    let kind = first;
    const isInCopy = () => kind === 'review' && copy.checked && Boolean(agents.find(({ id }) => id === agent.value)?.usesFolder);
    const showPlace = () => {
        const usesFolder = Boolean(agents.find(({ id }) => id === agent.value)?.usesFolder);
        copyField.hidden = kind !== 'review' || !usesFolder;
        checkField.hidden = !check?.isOn || kind === 'review' || !usesFolder;
        intro.textContent = `A new chat opens in ${isInCopy() ? 'a separate copy of' : 'the same folder,'} ${sessionOf(chatId)?.folder || getDefaultFolder()}. This one stays as it is.`;
    };
    /** Only when the text of this kind is on screen. */
    const fitWords = () => {
        const brief = briefs.get(kind);
        if (!brief || text.disabled) return;
        const words = withImageWords(withCopyWords(text.value, isInCopy()), brief.images.length, images.chosen().length);
        if (words === text.value) return;
        text.value = words;
        briefs.set(kind, { ...brief, text: words });
    };
    const showImageRemark = async () => {
        const { value } = agent;
        const chosen = agents.find(({ id }) => id === value);
        images.remark(chosen ? imageRemark(chosen, null) : null);
        fitWords();
        if (!chosen?.usesDramModel) return;
        const model = await getActiveModelUploadPolicy(null);
        if (agent.value === value) images.remark(imageRemark(chosen, model));
    };
    const showAgent = () => {
        showPlace();
        showImageRemark().catch((err) => { console.error('[Handover] Could not tell if the model reads images:', plainError(err)); });
    };
    const isReady = () => briefs.has(kind) && agent.value !== '';

    const show = async () => {
        const mine = kind;
        drawAgents(agent, agents, ownId, mine);
        showAgent();
        let brief = briefs.get(mine);
        if (!brief) {
            text.value = '';
            text.disabled = send.disabled = true;
            leftOut.hidden = true;
            images.show([]);
            say('Reading the record of this chat.');
            try {
                brief = await window.dram.handover.build(chatId, mine);
                briefs.set(mine, brief);
            } catch (err) {
                if (kind === mine) say(plainError(err), 'bad');
                return;
            }
            if (kind !== mine) return;
        }
        text.disabled = false;
        text.value = brief.text;
        images.show(brief.images);
        fitWords();
        text.scrollTop = 0;
        leftOut.hidden = brief.leftOut.length === 0;
        leftOutTitle.textContent = `Left out (${brief.leftOut.length})`;
        leftOutList.replaceChildren();
        for (const each of brief.leftOut) add(leftOutList, 'li', '', each);
        send.disabled = !isReady();
        if (agent.value) say('');
        else say(mine === 'review' ? 'DRAM has no agent here that it can keep from changing files.' : 'No agent is ready. Add one under Agent, above the chat.', 'bad');
    };
    kinds.addEventListener('change', (event) => {
        kind = (event.target as HTMLInputElement).value as HandoverKind;
        void show();
    });
    text.addEventListener('input', () => {
        const brief = briefs.get(kind);
        if (brief) briefs.set(kind, { ...brief, text: text.value });
    });
    copy.addEventListener('change', () => { showPlace(); fitWords(); });
    agent.addEventListener('change', showAgent);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (send.disabled || !isReady()) return;
        const words = text.value;
        const inCopy = isInCopy();
        const pictures = images.chosen();
        if (!words.trim()) return say('Write something for the new agent first.', 'bad');
        const fields = [...form.querySelectorAll<HTMLInputElement>('input, select, textarea, button')];
        for (const field of fields) field.disabled = true;
        say(`${inCopy ? 'Making the separate copy, and starting' : 'Starting'} ${agents.find(({ id }) => id === agent.value)?.name}.`);
        try {
            const id = await window.dram.handover.start(chatId, kind, agent.value, {
                inNewWorktree: inCopy, withImages: pictures.length > 0, withCheck: !checkField.hidden && takeCheck.checked
            });
            // Closed in the meantime, so the user does not want it any more.
            if (!box.isConnected) return void window.dram.chats.remove(id);
            await reopen(id);
            closeDialog();
            switchTab(id);
            sendText(id, words, 'brief', { images: pictures });
        } catch (err) {
            for (const field of fields) field.disabled = false;
            copy.disabled = whyNoCopy !== null;
            showAgent();
            say(plainError(err), 'bad');
        }
    });

    // A press beside the dialog does not close it, because that would lose what the user wrote.
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => {
        (opener?.isConnected ? opener : document.querySelector<HTMLElement>('.chat-bar-handover') ?? document.getElementById('message-input'))?.focus();
    } });
    document.body.appendChild(overlay);
    kinds.querySelector<HTMLInputElement>('input:checked')?.focus();
    await show();
}

/** Takes the last answer of a review to the chat that it is about. The user cuts it down there, and sends it. */
export async function takeFindingsBack(chatId: string): Promise<void> {
    const review = sessionOf(chatId);
    const answer = [...(review?.messages ?? [])].reverse().find(({ role, content, meta }) => role === 'assistant' && !meta?.failed && content.trim());
    if (!review?.from || !answer) {
        showToast({ message: 'This review has no answer yet.', type: 'info' });
        return;
    }
    const name = getEngines().find(({ id }) => id === engineIdOf(chatId))?.name ?? 'Another agent';
    if (!await reopen(review.from.chatId)) {
        showToast({ message: 'The chat that this review is about was deleted.', type: 'error' });
        return;
    }
    switchTab(review.from.chatId);
    putInMessage(findingsText(name, answer.content), 'The findings are in the message box. Delete what you do not want, then send the rest.');
    document.getElementById('message-input')?.focus();
}
