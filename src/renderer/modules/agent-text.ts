/** The words of the Agents window. Pure, so that they can be tested without a page. */
import type { AgentLaunch, AgentReport, AgentsView, KnownAgent, PublicAgent } from '../../shared/types/agents.js';

const date = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const showDate = (iso: string) => date.format(new Date(iso));

/** What main said, without what Electron puts around it. */
export const plainError = (err: any) => String(err?.message || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

/** The full command. Quotes only show where an argument ends: DRAM passes each one on as it is. */
export function commandText({ program, args, env }: AgentLaunch): string {
    const quote = (value: string) => (value === '' || /\s/.test(value) ? `"${value}"` : value);
    return [...Object.entries(env).map(([name, value]) => `${name}=${quote(value)}`), [program, ...args].map(quote).join(' ')].join('\n');
}

export const SIGN_IN_TEXT = 'DRAM starts this agent and asks it to sign you in. Most agents open a page in your browser. The agent keeps the sign-in itself, and DRAM sees no password.';
/** When the agent wants a key, or its own terminal. */
export const SIGN_IN_ELSEWHERE = 'DRAM cannot do this for the agent. Follow its own words above, in a terminal or in its settings.';

export const sizeText = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

const REOPENS = { whole: 'Yes', silent: 'Yes, but it does not show again what was said', no: 'No. After a restart it starts again from nothing' };

/** What the test found out, as names and values. */
export function reportRows(report: AgentReport): [string, string][] {
    const ways = report.signIn.map(({ name, description }) => (description ? `${name}: ${description}` : name)).join('\n');
    const needs = report.needsSignIn === null ? 'It does not say' : report.needsSignIn ? 'Yes, before the first chat' : 'No, it is ready';
    const rows: [string, string][] = [
        ['Calls itself', [report.name, report.version].filter(Boolean).join(' ') || 'It gives no name'],
        ['Needs a sign-in', needs],
        ['Ways to sign in', ways || 'None listed'],
        ['Reads images', report.images ? 'Yes' : 'No'],
        ['Goes on with old chats', REOPENS[report.reopens]],
        ['Web tool servers', report.webTools ? 'Yes' : 'No, only ones on this computer'],
        ['Tested', showDate(report.testedAt)]
    ];
    return rows;
}

export function knownText({ added, isAvailable, newer }: KnownAgent): string {
    const origin = added && `Added by you, not checked by DRAM${added.version ? ` · version ${added.version}` : ''}`;
    return [origin, newer && `${newer.version} is out`, !isAvailable && 'Not found on this computer', added?.report.needsSignIn && 'Needed a sign-in when it was tested'].filter(Boolean).join(' · ') || 'Ready';
}

/** One or two words on where an agent from the public list stands. */
export function offerState({ addedVersion, version, launch, source }: PublicAgent): string {
    if (addedVersion !== null) return !addedVersion || addedVersion === version ? 'Added' : `Added, ${version} is out`;
    if (launch) return 'On this computer';
    return source ? '' : 'Not for this computer';
}

/** An app with a window can have the agent's name without being the agent, so this does not say that the user has nothing. */
export const notFoundText = (name: string) =>
    `DRAM did not find the command-line program of ${name}. A desktop app with the same name does not count, because DRAM cannot talk to it.`;

/** Before the download of a version that takes the place of an older one. */
export const newerText = ({ name, version, addedVersion }: PublicAgent) =>
    `${name} ${version} is out. You have ${addedVersion}, and DRAM goes on with that one until you have tested and added the new one.`;

export const TEST_TEXT = 'The test starts this program, reads what it says about itself, and stops it. It sends no prompt and costs nothing. The program runs with your rights, so test only what you trust.';

/** The program can share its data with an app the user has, and upgrade that data as soon as it starts. */
export const SHARED_DATA_TEXT = 'If you already use this agent in another app, both may keep their chats and settings in the same place. A newer version can change them when it first starts, and the older app may not read them after that. Make a copy first if they matter to you.';

export function listText({ source, updatedAt, error, offers, skipped }: AgentsView): string {
    if (source === 'none') return `${error} You can still use your own command.`;
    const left = skipped ? ` ${skipped} more could not be read and ${skipped === 1 ? 'is' : 'are'} left out.` : '';
    return `${offers.length} ${offers.length === 1 ? 'agent' : 'agents'} from the public ACP registry. DRAM has not checked them.${left}`
        + (source === 'saved' && updatedAt ? ` This list is from ${showDate(updatedAt)}. ${error}` : '');
}

export function findOffers(offers: PublicAgent[], query: string): PublicAgent[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return offers.filter(({ id, name, description }) => words.every((word) => `${id} ${name} ${description}`.toLowerCase().includes(word)));
}
