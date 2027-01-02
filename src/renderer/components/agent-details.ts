/**
 * One agent in the Agents window: what would run, and the steps to get it, test it and add it.
 *
 * Invariants:
 * - The full command and its folder are on screen before anything starts.
 * - A download has its own question, with the address and the size. A test never downloads.
 */
import type { AgentLaunch, AgentReport, AgentSourceInfo, AgentTarget, KnownAgent, PublicAgent, SignInWay } from '../../shared/types/agents.js';
import { commandText, newerText, notFoundText, plainError, reportRows, SHARED_DATA_TEXT, SIGN_IN_ELSEWHERE, SIGN_IN_TEXT, sizeText, TEST_TEXT } from '../modules/agent-text.js';
import { add } from './dialog-utils.js';

/** What a page of the window may ask of the window itself. */
export interface AgentsPage {
    /** Empties the window and gives it a title, with a way back to the list. */
    begin(title: string): HTMLElement;
    showList(message?: string, tone?: '' | 'bad'): Promise<void>;
    /** Reads the list again and goes back to this agent. */
    showOfferAgain(offerId: string): Promise<void>;
    showOwnCommand(filled?: { name: string; args: string[] }): void;
    /** True while something runs, so that a stray click does not close the window and stop it. */
    setBusy(isBusy: boolean): void;
}

const api = () => window.dram.agents;

export function addButton(parent: HTMLElement, label: string, tone: 'yes' | 'no', onPress: () => unknown): HTMLButtonElement {
    const button = add(parent, 'button', `dialog-choice-button ${tone}`, label) as HTMLButtonElement;
    button.type = 'button';
    button.addEventListener('click', () => { void onPress(); });
    return button;
}

export function addRows(parent: HTMLElement, rows: [string, string][]): void {
    const list = add(parent, 'dl', 'agents-facts');
    for (const [name, value] of rows) {
        add(list, 'dt', '', name);
        add(list, 'dd', '', value);
    }
}

function addLink(parent: HTMLElement, label: string, url: string | null): void {
    if (!url) return;
    const link = add(parent, 'button', 'agents-link', label) as HTMLButtonElement;
    link.type = 'button';
    link.title = url;
    link.addEventListener('click', () => { void window.dram.shell.openExternal(url); });
}

/** The part at the bottom that changes with each step: some words, and the buttons that fit them. */
function makeSteps(body: HTMLElement) {
    const words = add(body, 'p', 'agents-status');
    words.setAttribute('role', 'status');
    const facts = add(body, 'div', '');
    const buttons = add(body, 'div', 'dialog-choice-buttons');
    return {
        say(text: string, tone: '' | 'good' | 'bad' = '') {
            words.textContent = text;
            words.dataset.tone = tone;
        },
        /** Starts a step without the facts and buttons of the last one. */
        clear() {
            facts.replaceChildren();
            buttons.replaceChildren();
        },
        facts,
        button: (label: string, tone: 'yes' | 'no', onPress: () => unknown) => addButton(buttons, label, tone, onPress)
    };
}
type Steps = ReturnType<typeof makeSteps>;

/** Runs something that the user can stop. */
async function runJob<T>(page: AgentsPage, steps: Steps, text: string, work: () => Promise<T>): Promise<T> {
    steps.clear();
    steps.say(text);
    steps.button('Stop', 'no', () => api().stop()).focus();
    page.setBusy(true);
    try {
        return await work();
    } finally {
        page.setBusy(false);
        steps.clear();
    }
}

function offerTest(page: AgentsPage, steps: Steps, name: string, target: AgentTarget): void {
    const test = async () => {
        let report: AgentReport;
        try {
            report = await runJob(page, steps, `Starting ${name}. This can take a minute. No prompt is sent.`, () => api().test(target));
        } catch (err) {
            steps.say(`${plainError(err)}\nIt was not added.`, 'bad');
            steps.button('Test again', 'yes', test).focus();
            return;
        }
        steps.say(`${name} works with DRAM. It has stopped again.`, 'good');
        addRows(steps.facts, reportRows(report));
        steps.button('Add it', 'yes', async () => {
            steps.clear();
            try {
                await api().add();
                await page.showList(`${name} was added. Press "Agent" above a new chat to use it.`);
            } catch (err) {
                steps.say(plainError(err), 'bad');
            }
        }).focus();
    };
    steps.say(`${TEST_TEXT}\n\n${SHARED_DATA_TEXT}`);
    steps.button('Test it', 'yes', test);
}

function addCommand(body: HTMLElement, launch: AgentLaunch): void {
    add(body, 'h4', 'agents-heading', 'What will run');
    add(body, 'pre', 'dialog-choice-detail', commandText(launch));
    add(body, 'p', 'agents-note', 'It starts in an empty folder of DRAM\'s own. A chat gives it a folder to work in later.');
}

// ---- An agent from the public list -----------------------------------------

function offerDownload(page: AgentsPage, steps: Steps, offer: PublicAgent, source: Exclude<AgentSourceInfo, { kind: 'self' }>): void {
    const from = source.kind === 'download' ? source.from : `npm, as the package ${source.package}`;
    const check = source.kind === 'download'
        ? `It must match the SHA-256 from the public list, or DRAM deletes it:\n${source.sha256}`
        : 'npm compares each package with its own checksum. No package may run a script while it installs.';
    const start = async () => {
        const stopListening = api().onProgress(({ offerId, received, total }) => {
            if (offerId === offer.id) steps.say(`Downloading ${offer.name}: ${sizeText(received)}${total ? ` of ${sizeText(total)}` : ''}`);
        });
        try {
            await runJob(page, steps, `Downloading ${offer.name}.`, () => api().install(offer.id));
            await page.showOfferAgain(offer.id);
        } catch (err) {
            steps.say(plainError(err), 'bad');
            steps.button('Try again', 'yes', ask);
        } finally {
            stopListening();
        }
    };
    const ask = async () => {
        steps.clear();
        steps.say('Asking how large it is.');
        const size = source.kind === 'download' ? await api().downloadSize(offer.id).catch(() => null) : null;
        steps.say(`Download ${offer.name} ${offer.version}? This does not start it.`);
        addRows(steps.facts, [['From', from], ['Size', size ? sizeText(size) : 'Not known'], ['Goes into', source.folder], ['Check', check]]);
        steps.button('No', 'no', show).focus();
        steps.button('Yes, download it', 'yes', start);
    };
    const show = () => {
        steps.clear();
        steps.say(`${offer.addedVersion ? newerText(offer) : notFoundText(offer.name)} DRAM can get the program from ${from}.`);
        steps.button('Download...', 'yes', ask);
    };
    show();
}

export function showOffer(page: AgentsPage, offer: PublicAgent): void {
    const { name, version, authors, license, description, launch, source } = offer;
    const body = page.begin(name);
    add(body, 'p', 'dialog-choice-message', description);
    add(body, 'p', 'agents-note', [`Version ${version}`, authors.length > 0 && `by ${authors.join(', ')}`, license && `licence: ${license}`].filter(Boolean).join(' · '));
    const links = add(body, 'p', 'agents-links');
    addLink(links, 'Website', offer.website);
    addLink(links, 'Source code', offer.repository);
    addLink(links, 'Licence', offer.licenseUrl);

    if (launch) {
        addCommand(body, launch);
        if (!offer.isCertain) add(body, 'p', 'agents-warning', 'DRAM found this program by its name only. Check that the path above is the agent you mean, and not another product.');
        offerTest(page, makeSteps(body), name, { offerId: offer.id });
        return;
    }
    const steps = makeSteps(body);
    if (!source) {
        steps.say(`${name} has nothing for this kind of computer.`);
    } else if (source.kind === 'self') {
        steps.say(`${source.why} You can get it yourself, and then add it with your own command:\n${source.how}`);
        steps.button('Use your own command', 'yes', () => page.showOwnCommand({ name, args: source.args }));
    } else {
        offerDownload(page, steps, offer, source);
    }
}

// ---- An agent that DRAM has ------------------------------------------------

function offerSignIn(page: AgentsPage, body: HTMLElement, { id, name }: KnownAgent, facts: HTMLElement, ways: SignInWay[]): void {
    add(body, 'h4', 'agents-heading', 'Sign in');
    const steps = makeSteps(body);
    const able = ways.filter((way) => way.id !== undefined);
    if (able.length === 0) return steps.say(SIGN_IN_ELSEWHERE);
    const show = (text = SIGN_IN_TEXT, tone: '' | 'good' | 'bad' = '') => {
        steps.clear();
        steps.say(text, tone);
        for (const way of able) steps.button(able.length === 1 ? 'Sign in' : way.name, 'yes', () => signIn(way));
    };
    const signIn = async (way: SignInWay) => {
        try {
            const report = await runJob(page, steps, `${name} is signing you in. Look at your browser. This window waits for 10 minutes.`, () => api().signIn(id, way.id!));
            facts.replaceChildren();
            addRows(facts, reportRows(report));
            show(report.needsSignIn ? `${name} says that it still needs a sign-in.` : `You are signed in. If an open chat still asks for it, restart DRAM.`, report.needsSignIn ? 'bad' : 'good');
        } catch (err) {
            show(plainError(err), 'bad');
        }
    };
    show();
}

export function showKnown(page: AgentsPage, agent: KnownAgent): void {
    const { name, added } = agent;
    if (!added) return;
    const body = page.begin(name);
    add(body, 'p', 'agents-warning', 'Added by you, not checked by DRAM.');
    addCommand(body, added.launch);
    add(body, 'h4', 'agents-heading', 'What the test found');
    const facts = add(body, 'div', '');
    addRows(facts, reportRows(added.report));
    if (added.report.signIn.length > 0) offerSignIn(page, body, agent, facts, added.report.signIn);
}

// ---- The user's own command ------------------------------------------------

function addField(form: HTMLElement, label: string, hint: string, tag: 'input' | 'textarea', value: string): HTMLInputElement {
    const row = add(form, 'label', 'agents-field');
    add(row, 'span', 'agents-heading', label);
    const field = add(row, tag, 'mono-input') as HTMLInputElement;
    field.value = value;
    field.spellcheck = false;
    add(row, 'span', 'agents-note', hint);
    return field;
}

export function showOwnCommand(page: AgentsPage, filled = { name: '', args: [] as string[] }, command = ''): void {
    const body = page.begin('Use your own command');
    add(body, 'p', 'dialog-choice-message', 'For any agent that speaks ACP (Agent Client Protocol) over its input and output.');
    const form = add(body, 'form', 'agents-form') as HTMLFormElement;
    const name = addField(form, 'Name', 'What DRAM calls it.', 'input', filled.name);
    const program = addField(form, 'Command', 'A full path, or a name that works in a terminal. Without arguments.', 'input', command);
    const args = addField(form, 'Arguments', 'One on each line, exactly as the program should get them. Do not put keys or passwords here.', 'textarea', filled.args.join('\n'));
    const problem = add(form, 'p', 'agents-status');
    problem.setAttribute('role', 'alert');
    problem.dataset.tone = 'bad';
    const buttons = add(form, 'div', 'dialog-choice-buttons');
    const next = add(buttons, 'button', 'dialog-choice-button yes', 'Continue') as HTMLButtonElement;
    next.type = 'submit';
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const target = { name: name.value.trim(), command: program.value.trim(), args: args.value.split('\n').map((arg) => arg.trim()).filter(Boolean) };
        next.disabled = true;
        api().resolve(target).then((launch) => {
            const details = page.begin(target.name);
            addCommand(details, launch);
            const steps = makeSteps(details);
            offerTest(page, steps, target.name, target);
            steps.button('Change it', 'no', () => showOwnCommand(page, target, target.command));
        }, (err) => {
            problem.textContent = plainError(err);
            next.disabled = false;
        });
    });
    (filled.name ? program : name).focus();
}
