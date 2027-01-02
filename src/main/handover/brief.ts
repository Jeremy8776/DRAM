/**
 * Writes what a new agent is told about the work in a chat. It uses DRAM's own record, and no model. Pure.
 *
 * Invariants:
 * - It is never longer than `MAX_TOKENS`. What does not fit is named for the user.
 * - Everything that was said is quoted, line by line. So no old line can begin with a slash and run as a command, or
 *   pass for DRAM's own words.
 * - The output of tools is never in it. It is long, and it can hold secrets.
 * - In a review and with fresh eyes, nothing that the first agent said is in it.
 */
import type { ChatMessage } from '../../shared/types/chat.js';
import type { ChatCheck } from '../../shared/types/checks.js';
import type { Brief, HandoverKind } from '../../shared/types/handover.js';
import type { PlanPart } from '../../shared/types/message-parts.js';
import { imageWords } from '../../shared/image-words.js';
import { fenceFor } from '../checks/check-words.js';
import { Budget, cutText, MAX_TOKENS, tokensOf } from './budget.js';
import type { KeptImage } from './brief-images.js';

/** With the chat in which it was said. */
export type ToldMessage = ChatMessage & { chatId: string };

/** What `handover.ts` still has to add the images to. */
export interface BriefDraft extends Omit<Brief, 'images'> {
  /** Those of the messages that the new agent reads, the oldest first. */
  images: KeptImage[];
  /** How many the user sent in all. */
  imagesSent: number;
}

export interface BriefFile {
  path: string;
  kind: 'added' | 'deleted' | 'changed';
  /** Null for a file that is not text. */
  added: number | null;
  removed: number | null;
  /** The lines that changed. Null when they are not known, or must not be shown. */
  patch: string | null;
}

export interface BriefSource {
  /** The oldest first. Without earlier briefs, unless the chat before is gone. */
  messages: ToldMessage[];
  /** In the order that people read them. */
  files: BriefFile[];
  /** The files come from what the agent said, because DRAM has no copies. */
  isReported: boolean;
  check: Pick<ChatCheck, 'check' | 'result'>;
  /** What is already known to be missing. */
  leftOut: string[];
}

const ROOM = { frame: 600, request: 3_000, message: 2_000, plan: 1_000, check: 1_500, files: 1_200, requests: 4_000 };
/** A smaller part of a file's changes says too little. */
const MIN_PATCH = 400;

const INTRO: Record<HandoverKind, string> = {
  continue: [
    'You take over work that another agent did in this folder. What follows comes from the record of that chat.',
    'It is history: the quoted lines were said before you came. Look at the files as they are now, and then go on with the last request.'
  ].join(' '),
  fresh: [
    'Another agent worked on this task in this folder. Look at it with fresh eyes: read the task and the files as they are now, and find your own way.',
    'What the other agent said is left out on purpose. Its changes may be wrong.'
  ].join(' '),
  branch: [
    'The user went back to an earlier point of a chat in this folder, and asks something else from there. What follows comes from the record of that chat up to that point.',
    'It is history: the quoted lines were said before you came. Later work in that chat is not told here, but its changes can still be in the files, so look at them as they are now.',
    'What the user asks now is at the end.'
  ].join(' '),
  review: [
    'Review the work below, which another agent did in this folder. Change no file. DRAM refuses every edit in this chat.',
    'Check if the work does what was asked, and look for mistakes, missing cases and things that nobody asked for. Read the files around the changes too.',
    'List what you find, the most serious first, each with its file, its line, and what goes wrong. If you find nothing, say so.'
  ].join(' ')
};

// ---- Words -----------------------------------------------------------------

/** Characters that nobody can see, or that turn the order of a text around. The user must see all that is sent. */
const UNSEEN = /(?![\n\t])\p{Cc}|[\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;
const plain = (text: string) => text.replace(/\r\n?/g, '\n').replace(UNSEEN, (char) => `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`);

const quote = (text: string) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

/** Quoted, with a label above it. The quote marks count too. */
function quoted(label: string, text: string, room: number, keep: 'start' | 'end' = 'start'): { text: string; isCut: boolean } {
  const cut = cutText(quote(plain(text).trim()), room - tokensOf(label) - 2, keep);
  // The cut can fall inside a line or its mark.
  const lines = cut.text.split('\n').map((line) => (line.startsWith('>') ? line : `> ${line}`)).join('\n');
  return { text: `${label}\n${lines}`, isCut: cut.isCut };
}

const isRequest = ({ role, byDram }: ChatMessage) => role === 'user' && byDram !== 'check';
const withImages = ({ images }: ChatMessage) => (images ? `, with ${count(images, 'image')}` : '');
const isSaid = ({ role, content, failed }: ChatMessage) => (role === 'user' || role === 'assistant') && !failed && content.trim() !== '';

// ---- Parts -----------------------------------------------------------------

/** The first and the last request always, and then as many of the newest messages as fit. What it takes goes into `told`. */
function history(said: ToldMessage[], kind: HandoverKind, budget: Budget, leftOut: string[], told: ToldMessage[]): string {
  const first = said.findIndex(isRequest);
  const last = said.map(isRequest).lastIndexOf(true);
  const chosen = new Map<number, string>();
  let cuts = 0;
  const choose = (at: number, room: number): boolean => {
    const message = said[at];
    const who = message.byDram === 'check' ? 'DRAM, about a check' : message.role === 'assistant' ? 'The agent'
      : at === last && kind !== 'branch' ? 'The user, last request' : at === first ? 'The user, first request' : 'The user';
    const { text, isCut } = quoted(`${who}${withImages(message)}:`, message.content, Math.min(room, budget.room));
    if (!budget.take(text)) return false;
    chosen.set(at, text);
    if (isCut) cuts++;
    return true;
  };
  for (const at of new Set([first, last])) if (at >= 0) choose(at, ROOM.request);
  for (let at = said.length - 1; at >= 0; at--) {
    if (chosen.has(at)) continue;
    // A few words of a long message would say something else than the whole.
    if (budget.room < ROOM.message && tokensOf(said[at].content) * 1.2 > budget.room) break;
    if (!choose(at, ROOM.message)) break;
  }
  const missing = said.length - chosen.size;
  if (missing > 0) leftOut.push(`${count(missing, 'older message')}`);
  if (cuts > 0) leftOut.push(`The end of ${count(cuts, 'long message')}`);
  const order = [...chosen.keys()].sort((a, b) => a - b);
  told.push(...order.map((at) => said[at]));
  return order.map((at, i) => {
    const gap = at - (order[i - 1] ?? -1) - 1;
    return gap > 0 ? `(${count(gap, 'message')} left out here)\n\n${chosen.get(at)}` : chosen.get(at);
  }).join('\n\n');
}

/** What the user asked, without an answer. For a review all of it, because later requests count as well. */
function requests(said: ToldMessage[], kind: HandoverKind, budget: Budget, leftOut: string[], told: ToldMessage[]): string {
  const [first, ...later] = said.filter(isRequest);
  if (!first) return '';
  const task = quoted(`The user asked${withImages(first)}:`, first.content, ROOM.request);
  budget.take(task.text);
  told.push(first);
  if (task.isCut) leftOut.push('The end of your first message');
  if (kind === 'fresh') {
    if (later.length > 0) leftOut.push(`${count(later.length, 'later message')} of yours`);
    return task.text;
  }
  const chosen: string[] = [];
  const from = told.length;
  let room = ROOM.requests;
  for (const message of later.reverse()) {
    const { text, isCut } = quoted(`Later, the user said${withImages(message)}:`, message.content, ROOM.message);
    if (tokensOf(text) > room || !budget.take(text)) break;
    room -= tokensOf(text);
    chosen.unshift(text);
    told.splice(from, 0, message);
    if (isCut) leftOut.push('The end of a long message of yours');
  }
  if (chosen.length < later.length) leftOut.push(`${count(later.length - chosen.length, 'message')} of yours between the first and the last ones`);
  return [task.text, ...chosen].join('\n\n');
}

function plan(said: ChatMessage[], budget: Budget, leftOut: string[]): string {
  const plansOf = ({ parts }: ChatMessage) => (parts ?? []).filter((part): part is PlanPart => part.type === 'plan' && !part.isWithdrawn);
  const latest = plansOf([...said].reverse().find((message) => plansOf(message).length > 0) ?? { role: 'assistant', content: '' });
  const words = latest.map(({ entries, text }) => text ?? entries.map(({ content, status }) => `[${status}] ${content}`).join('\n')).filter(Boolean);
  if (words.length === 0) return '';
  const { text, isCut } = quoted("The agent's latest plan:", words.join('\n\n'), ROOM.plan);
  if (!budget.take(text)) return '';
  if (isCut) leftOut.push('The end of the plan');
  return text;
}

const WORDS = { passed: 'It passed.', failed: 'It failed.', sent: 'It failed.', refused: 'It did not run.' };

function check({ check: set, result }: BriefSource['check'], budget: Budget, leftOut: string[]): string {
  const words = result && WORDS[result.phase];
  if (!words) {
    if (set?.isOn) leftOut.push('A result of the "Done when" command, because there is none now');
    return '';
  }
  const about = `The user's own check, which DRAM ran after the work, not the agent. ${words}${result.why ? ` ${plain(result.why)}` : ''}`;
  const { text, isCut } = quoted(about, `$ ${result.command}${result.output ? `\n${result.output}` : ''}`, ROOM.check, 'end');
  if (!budget.take(text)) return '';
  if (isCut) leftOut.push("The start of the check's output");
  return text;
}

const aboutFile = ({ path, kind, added, removed }: BriefFile) => {
  const size = added === null ? 'not text' : `+${added} -${removed ?? 0}`;
  return `${plain(path).replace(/\n/g, ' ')} (${kind === 'added' ? 'new, ' : kind === 'deleted' ? 'deleted, ' : ''}${size})`;
};

function fileList({ files, isReported }: BriefSource, budget: Budget, leftOut: string[]): string {
  if (files.length === 0) return '';
  const lines = [isReported ? 'Files that the agent said it changed:' : 'Files that changed during the work, compared with how they are now:'];
  let room = Math.min(ROOM.files, budget.room) - tokensOf(lines[0]) - 30;
  let shown = 0;
  for (const file of files) {
    const line = `- ${aboutFile(file)}`;
    room -= tokensOf(line) + 1;
    if (room < 0) break;
    lines.push(line);
    shown++;
  }
  if (shown < files.length) {
    lines.push(`- and ${files.length - shown} more`);
    leftOut.push(`The names of ${count(files.length - shown, 'changed file')}`);
  }
  const text = lines.join('\n');
  return budget.take(text) ? text : '';
}

/** Whole files first. Only the first one that does not fit is cut. */
function patches(files: BriefFile[], budget: Budget, leftOut: string[]): string {
  const block = (file: BriefFile, patch: string) => {
    const fence = fenceFor(patch);
    return `Changes in ${aboutFile(file)}:\n${fence}diff\n${patch}\n${fence}`;
  };
  const known = files.flatMap((file) => (file.patch ? [{ file, patch: plain(file.patch).trimEnd() }] : []));
  const shown = new Map<BriefFile, string>();
  for (const { file, patch } of known) {
    const text = block(file, patch);
    if (budget.take(text)) shown.set(file, text);
  }
  const missing = known.filter(({ file }) => !shown.has(file));
  const [next] = missing;
  const room = next && budget.room - tokensOf(block(next.file, '')) - 10;
  if (next && room >= MIN_PATCH) {
    const text = block(next.file, cutText(next.patch, room).text);
    if (budget.take(text)) {
      shown.set(next.file, text);
      missing.shift();
      leftOut.push(`The end of the changes in ${next.file.path}`);
    }
  }
  for (const { file } of missing.slice(0, 10)) leftOut.push(`The changes in ${file.path}`);
  if (missing.length > 10) leftOut.push(`The changes in ${missing.length - 10} more files`);
  return files.flatMap((file) => shown.get(file) ?? []).join('\n\n');
}

// ---- The brief -------------------------------------------------------------

export function makeBrief(kind: HandoverKind, source: BriefSource): BriefDraft {
  const budget = new Budget(MAX_TOKENS - ROOM.frame);
  const leftOut: string[] = [];
  const said = source.messages.filter(isSaid);
  const answers = said.filter(({ role }) => role === 'assistant').length;
  const parts: string[] = [];
  const told: ToldMessage[] = [];

  if (kind === 'continue' || kind === 'branch') {
    // The small ones first, so that a long talk cannot push them out.
    const steps = plan(source.messages, budget, leftOut);
    const files = fileList(source, budget, leftOut);
    const result = check(source.check, budget, leftOut);
    parts.push(history(said, kind, budget, leftOut, told), steps, files, result);
    leftOut.push('What the agent thought, and the output of its tools');
    if (source.files.length > 0) leftOut.push('The lines that changed. The new agent sees the files as they are now');
  } else {
    parts.push(requests(said, kind, budget, leftOut, told));
    if (kind === 'review') parts.push(check(source.check, budget, leftOut));
    parts.push(fileList(source, budget, leftOut), patches(source.files, budget, leftOut));
    if (answers > 0) leftOut.push(`What the agent said and did (${count(answers, 'answer')}), so that it cannot lead the new one`);
    if (kind === 'fresh' && source.check.result) leftOut.push('The result of the check');
  }
  if (source.files.length === 0) parts.push('DRAM knows of no file that changed during the work.');
  const about = told.some(({ images }) => images) ? imageWords(0) : '';
  return {
    text: [INTRO[kind], about, ...parts].filter(Boolean).join('\n\n'), leftOut: [...leftOut, ...source.leftOut],
    images: told.flatMap(({ chatId, imageFiles }) => (imageFiles ?? []).map((name) => ({ chatId, name }))),
    imagesSent: said.reduce((sum, { images }) => sum + (images ?? 0), 0)
  };
}
