/**
 * Builds the record of a reply, piece by piece. Main uses it for the history that an agent replays, and the
 * interface for a live turn, so both give the same record. Pure.
 *
 * Invariants:
 * - The list that goes in is never changed. When nothing changes, the same list comes back.
 * - A part that did not change stays the same object, so that its drawing can be kept.
 * - Everything except the reply's own text has a size limit, and what was cut says so.
 */
import type { AgentPart, DiffPart, FileLocation, LastingPart, MailPart, MessagePart, PartChange, PartNews, PlanEntry, RowPart, SummaryPart, ToolPart, ToolReport, ToolStatus } from './types/message-parts.js';

const MAX_LABEL = 500;
const MAX_OUTPUT = 10_000;
const MAX_DIFF_SIDE = 50_000;
const MAX_THOUGHT = 50_000;
const MAX_DOCUMENT = 50_000;
const MAX_ENTRIES = 200;
/** All thoughts, output and changes of one reply together. The oldest go first. */
const MAX_WORK = 300_000;
/** What one subagent said and did. The oldest goes first, and its words count too. */
const MAX_SUBAGENT = 100_000;
const MADE_ID = 'no-id-';

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

// ---- Limits -----------------------------------------------------------------

/** Keeps both ends, because a command's result is often in its last lines. The answer fits the limit itself. */
function cutMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor((limit - 50) / 2);
  return `${text.slice(0, half)}\n[... ${text.length - 2 * half} characters left out ...]\n${text.slice(-half)}`;
}

/** Only the lines that change, because many agents send the whole file before and after. */
export function changedLines(oldText: string, newText: string): { before: string[]; after: string[] } {
  const before = oldText ? oldText.split('\n') : [];
  const after = newText.split('\n');
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { before: before.slice(start, before.length - end), after: after.slice(start, after.length - end) };
}

type Change = Omit<DiffPart, 'type' | 'toolId'>;

/** The lines around a long change go first. Only a change that is still too long loses a part of itself. */
function cutChange(change: Change): Change {
  const fits = ({ oldText, newText }: Change) => (oldText?.length ?? 0) <= MAX_DIFF_SIDE && newText.length <= MAX_DIFF_SIDE;
  if (fits(change)) return change;
  const { before, after } = changedLines(change.oldText ?? '', change.newText);
  return {
    path: change.path,
    oldText: change.oldText === null ? null : cutMiddle(before.join('\n'), MAX_DIFF_SIDE),
    newText: cutMiddle(after.join('\n'), MAX_DIFF_SIDE),
    shortened: true
  };
}

/** Safe to use twice on the same report. */
export function cutReport(report: ToolReport): ToolReport {
  const cut: ToolReport = { ...report };
  const limits = { name: MAX_LABEL, title: MAX_LABEL, kind: MAX_LABEL, url: MAX_LABEL, query: MAX_LABEL, command: MAX_OUTPUT, output: MAX_OUTPUT };
  for (const [key, limit] of Object.entries(limits)) {
    const text = report[key];
    if (typeof text !== 'string' || text.length <= limit) continue;
    cut[key] = cutMiddle(text, limit);
    cut.shortened = true;
  }
  if (report.locations && report.locations.length > MAX_ENTRIES) {
    cut.locations = report.locations.slice(0, MAX_ENTRIES);
    cut.shortened = true;
  }
  if (report.diffs) {
    cut.diffs = report.diffs.slice(0, MAX_ENTRIES).map(cutChange);
    if (report.diffs.length > MAX_ENTRIES) cut.shortened = true;
  }
  return cut;
}

function sizeOf(part: MessagePart): number {
  switch (part.type) {
    case 'text': return 0;
    case 'tool': return part.output?.length ?? 0;
    case 'diff': return (part.oldText?.length ?? 0) + part.newText.length;
    case 'agent': return part.parts.reduce((sum, each) => sum + fullSizeOf(each), 0);
    default: return part.text?.length ?? 0;
  }
}

/** Counts the words of a reply too. */
const fullSizeOf = (part: MessagePart): number => (part.type === 'text' ? part.text.length : sizeOf(part));

function emptied(part: MessagePart): MessagePart {
  if (part.type === 'tool') return { ...part, output: undefined, shortened: true };
  if (part.type === 'diff') return { ...part, oldText: part.oldText === null ? null : '', newText: '', shortened: true };
  if (part.type === 'agent') return { ...part, parts: [], shortened: true };
  return part.type === 'text' ? part : { ...part, text: '', shortened: true };
}

function withinBudget(parts: MessagePart[]): MessagePart[] {
  let over = parts.reduce((sum, part) => sum + sizeOf(part), 0) - MAX_WORK;
  if (over <= 0) return parts;
  return parts.map((part) => {
    const size = sizeOf(part);
    if (over <= 0 || size === 0) return part;
    over -= size;
    return emptied(part);
  });
}

// ---- Adding -----------------------------------------------------------------

const replaceLast = (parts: MessagePart[], part: MessagePart) => [...parts.slice(0, -1), part];

export function addText(parts: MessagePart[], text: string, messageId?: string | null): MessagePart[] {
  const last = parts[parts.length - 1];
  const isSame = last?.type === 'text' && (!messageId || !last.messageId || last.messageId === messageId);
  if (isSame) return text ? replaceLast(parts, { ...last, text: last.text + text, ...(messageId ? { messageId } : {}) }) : parts;
  // Empty lines only kept it apart from what came before, which is now a part of its own.
  const start = text.replace(/^\n+/, '');
  return start ? [...parts, { type: 'text', text: start, ...(messageId ? { messageId } : {}) }] : parts;
}

export function addThought(parts: MessagePart[], text: string): MessagePart[] {
  if (!text) return parts;
  const last = parts[parts.length - 1];
  const whole = last?.type === 'thought' ? last.text + text : text;
  const isShortened = whole.length > MAX_THOUGHT || (last?.type === 'thought' && last.shortened);
  // The newest words stay, because they say what the agent does now.
  const thought: MessagePart = { type: 'thought', text: whole.slice(-MAX_THOUGHT), ...(isShortened ? { shortened: true as const } : {}) };
  return withinBudget(last?.type === 'thought' ? replaceLast(parts, thought) : [...parts, thought]);
}

const cutEntries = (entries: PlanEntry[]) => entries.slice(0, MAX_ENTRIES).map(({ content, status }) => ({ content: cutMiddle(content, MAX_LABEL), status: status.slice(0, 50) }));

/** A newer list of steps takes the place of the one before. An empty one removes it. Plans with an id are left alone. */
export function setPlan(parts: MessagePart[], entries: PlanEntry[]): MessagePart[] {
  const at = parts.findIndex((part) => part.type === 'plan' && part.id === undefined);
  if (entries.length === 0) return at < 0 ? parts : parts.filter((_, i) => i !== at);
  const plan: MessagePart = { type: 'plan', entries: cutEntries(entries) };
  return at < 0 ? [...parts, plan] : parts.map((part, i) => (i === at ? plan : part));
}

const isOver = ({ status }: ToolPart) => status === 'completed' || status === 'failed';
const aim = (tool: ToolReport) => JSON.stringify([tool.command, tool.url, tool.query, tool.locations?.[0]?.path].map((each) => each || ''));

/** Some engines give a call no id. Then an unfinished call with the same name and aim is the same one. */
function findTool(parts: MessagePart[], report: ToolReport): number {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.type !== 'tool') continue;
    if (report.id ? part.id === report.id : part.id.startsWith(MADE_ID) && part.name === (report.name || 'tool') && !isOver(part)
      && (aim(report) === aim({}) || aim(part) === aim(report))) return i;
  }
  return -1;
}

export function addTool(parts: MessagePart[], report: ToolReport): MessagePart[] {
  const { diffs, ...fields } = cutReport(report);
  const news = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== ''));
  const found = findTool(parts, report);
  const at = found < 0 ? parts.length : found;
  const known = (parts[at] as ToolPart | undefined) ?? { type: 'tool', id: `${MADE_ID}${parts.filter(({ type }) => type === 'tool').length + 1}`, name: 'tool', status: 'pending' };
  const tool = { ...known, ...news } as ToolPart;
  const before = parts.filter((part): part is DiffPart => part.type === 'diff' && part.toolId === tool.id);
  const after = diffs ? diffs.map((diff): DiffPart => ({ type: 'diff', toolId: tool.id, ...diff })) : before;
  if (found >= 0 && JSON.stringify([known, before]) === JSON.stringify([tool, after])) return parts;

  const rest = (list: MessagePart[]) => list.filter((part) => part.type !== 'diff' || part.toolId !== tool.id);
  return withinBudget([...rest(parts.slice(0, at)), tool, ...after, ...rest(parts.slice(at + 1))]);
}

/** The start stays, because a document says there what it is about. */
function cutDocument<Part extends Exclude<LastingPart, AgentPart>>(part: Part): Part {
  return part.text && part.text.length > MAX_DOCUMENT ? { ...part, text: part.text.slice(0, MAX_DOCUMENT), shortened: true } : part;
}

function cutLasting(part: LastingPart): LastingPart {
  if (part.type === 'plan') return cutDocument({ ...part, entries: cutEntries(part.entries) });
  if (part.type === 'mail') return cutDocument(part);
  const short = { ...part, ...(part.error ? { error: cutMiddle(part.error, MAX_LABEL) } : {}) };
  return short.type === 'agent' ? short : cutDocument(short);
}

/** The newest part with this type and id. */
export const findPart = (parts: MessagePart[], type: LastingPart['type'], id: string) =>
  parts.filter((part): part is LastingPart => part.type === type && 'id' in part && part.id === id).at(-1);

/** Parts that can still change when their reply is over. */
export const hasLasting = (parts: MessagePart[] | undefined): boolean => Boolean(parts?.some((part) => part.type === 'mail' || isRow(part) || (part.type === 'plan' && part.id !== undefined)));

/** Parts that have a row of their own in the chat, so a reply with one is never empty. */
export const isRow = (part: MessagePart): part is RowPart => part.type === 'summary' || part.type === 'agent' || (part.type === 'plan' && part.id !== undefined && part.text !== undefined);

/** Keeps the newest work of a subagent. */
function newestWork(parts: MessagePart[]): MessagePart[] {
  let over = parts.reduce((sum, part) => sum + fullSizeOf(part), 0) - MAX_SUBAGENT;
  if (over <= 0) return parts;
  let from = 0;
  for (; over > 0 && from < parts.length - 1; from++) over -= fullSizeOf(parts[from]);
  const [first, ...rest] = parts.slice(from);
  return [over > 0 && first.type === 'text' ? { ...first, text: first.text.slice(-MAX_SUBAGENT) } : first, ...rest];
}

/** Adds one piece of work, whoever did it. */
export function addNews(parts: MessagePart[], news: PartNews): MessagePart[] {
  if ('text' in news) return addText(parts, news.text, news.messageId);
  if ('thought' in news) return addThought(parts, news.thought);
  if ('tool' in news) return addTool(parts, news.tool);
  return 'entries' in news ? setPlan(parts, news.entries) : changePart(parts, news.change);
}

function changed(known: LastingPart | undefined, change: PartChange): LastingPart | undefined {
  if ('put' in change) {
    const { put } = change;
    if (put.type !== 'agent') return cutLasting(put);
    const { parts = [], shortened } = (known ?? {}) as Partial<AgentPart>;
    return cutLasting({ ...put, parts, ...(shortened ? { shortened } : {}) });
  }
  if (!known) return undefined;
  if (change.type !== 'agent') return cutLasting({ ...(known as SummaryPart | MailPart), text: (known as SummaryPart).text + change.add });
  const { parts } = known as AgentPart;
  const all = addNews(parts, change.news);
  const kept = all === parts ? all : newestWork(all);
  return all === parts ? known : { ...(known as AgentPart), parts: kept, ...(kept === all ? {} : { shortened: true as const }) };
}

export function changePart(parts: MessagePart[], change: PartChange): MessagePart[] {
  const { type, id } = 'put' in change ? change.put : change;
  const known = findPart(parts, type, id);
  const next = changed(known, change);
  if (!next || next === known) return parts;
  if (next.type === 'plan' && next.text === undefined && next.entries.length === 0) return known ? parts.filter((part) => part !== known) : parts;
  if (!known) return withinBudget([...parts, next]);
  // Work that was added is always new, and comparing all of it for each word would take long.
  const isSame = 'put' in change && JSON.stringify(known) === JSON.stringify(next);
  return isSame ? parts : withinBudget(parts.map((part) => (part === known ? next : part)));
}

/** DRAM closed in the meantime, so nobody knows what these subagents do now, and nothing can be sent to them. */
export const restParts = (parts: MessagePart[]): MessagePart[] => parts.map((part) => {
  if (part.type !== 'agent') return part;
  const { canStop: _gone, ...rest } = part;
  return isAtWork(part) ? { ...rest, state: 'unknown' } : rest;
});

/** As far as its agent says. */
export const isAtWork = ({ state }: Pick<AgentPart, 'state'>): boolean => state === 'running' || state === 'requires_action';

/** False for a reply that is only text, which needs no record beside its content. */
export const hasWork = (parts: MessagePart[] | undefined): parts is MessagePart[] => Boolean(parts?.some(({ type }) => type !== 'text'));

// ---- Reading ----------------------------------------------------------------

const ENDINGS: Record<string, ToolStatus> = {
  pending: 'pending', completed: 'completed', complete: 'completed', done: 'completed', success: 'completed', result: 'completed', end: 'completed',
  failed: 'failed', error: 'failed'
};

/** Text of a tool's result, whether it is one string or a list of content blocks. */
function resultText(result: any): string {
  if (typeof result === 'string') return result;
  const blocks = Array.isArray(result) ? result : result?.content;
  return typeof blocks === 'string' ? blocks : (Array.isArray(blocks) ? blocks : []).map((block) => block?.text).filter(isText).join('\n');
}

/** Reads the `data` of a `tool` event. Engines differ in what they send, and a name alone is enough. */
export function readToolData(data: any): ToolReport {
  const input = { ...data?.args, ...data?.input };
  const text = (...values: unknown[]) => values.find(isText);
  const path = text(data?.path, data?.file_path, input.path, input.file_path);
  const locations = readLocations(data?.locations);
  const diffs = Array.isArray(data?.diffs) ? data.diffs.filter(({ path, newText }) => isText(path) && typeof newText === 'string') : undefined;
  return {
    id: text(data?.toolCallId),
    name: text(data?.name, data?.tool, data?.toolName) ?? 'tool',
    status: data?.isError === true ? 'failed' : ENDINGS[data?.status || data?.phase || data?.state] ?? 'running',
    title: text(data?.title),
    kind: text(data?.kind),
    command: text(data?.command, input.command),
    url: text(data?.url, input.url),
    query: text(data?.query, input.query),
    locations: locations.length ? locations : path ? [{ path }] : undefined,
    output: text(data?.output, resultText(data?.result), resultText(data?.partialResult)),
    diffs,
    shortened: data?.shortened === true || undefined
  };
}

const STATUSES: ToolStatus[] = ['pending', 'running', 'completed', 'failed'];
const shortened = (value: any) => (value.shortened === true ? { shortened: true as const } : {});

/** Anything that is not a proper location is left out. */
export function readLocations(value: unknown): FileLocation[] {
  return (Array.isArray(value) ? value : []).filter((each) => isText(each?.path))
    .map(({ path, line }) => ({ path, ...(Number.isInteger(line) && line > 0 ? { line } : {}) }));
}

function readPart(value: any): MessagePart | null {
  switch (value?.type) {
    case 'text':
      return typeof value.text === 'string' ? { type: 'text', text: value.text, ...(isText(value.messageId) ? { messageId: value.messageId } : {}) } : null;
    case 'thought':
      return typeof value.text === 'string' ? { type: 'thought', text: value.text, ...shortened(value) } : null;
    case 'tool': {
      if (!isText(value.id) || !isText(value.name) || !STATUSES.includes(value.status)) return null;
      const texts = ['title', 'kind', 'command', 'url', 'query', 'output'].filter((key) => isText(value[key])).map((key) => [key, value[key]]);
      const locations = readLocations(value.locations);
      return { type: 'tool', id: value.id, name: value.name, status: value.status, ...Object.fromEntries(texts), ...(locations.length ? { locations } : {}), ...shortened(value) };
    }
    case 'diff': {
      const { toolId, path, oldText, newText } = value;
      if (!isText(toolId) || !isText(path) || typeof newText !== 'string' || (oldText !== null && typeof oldText !== 'string')) return null;
      return { type: 'diff', toolId, path, oldText, newText, ...shortened(value) };
    }
    case 'plan': {
      const entries = (Array.isArray(value.entries) ? value.entries : [])
        .filter((entry: any) => typeof entry?.content === 'string' && typeof entry.status === 'string')
        .map(({ content, status }: PlanEntry) => ({ content, status }));
      const { id, text, path, isWithdrawn } = value;
      const isWritten = typeof text === 'string' && isText(id);
      if (!isWritten) return entries.length ? { type: 'plan', ...(isText(id) ? { id } : {}), entries } : null;
      return { type: 'plan', id, entries, text, ...(isText(path) ? { path } : {}), ...(isWithdrawn === true ? { isWithdrawn } : {}), ...shortened(value) };
    }
    case 'summary': {
      const { id, status, text, error } = value;
      if (!isText(id) || !isText(status) || typeof text !== 'string') return null;
      return { type: 'summary', id, status, text, ...(isText(error) ? { error } : {}), ...shortened(value) };
    }
    case 'mail': {
      const { id, way, who, text } = value;
      if (!isText(id) || (way !== 'to' && way !== 'from') || typeof who !== 'string' || typeof text !== 'string') return null;
      return { type: 'mail', id, way, who, text, ...shortened(value) };
    }
    default:
      return null;
  }
}

/** The work of a subagent never holds another one, so a file cannot make this go deep. */
function readAgent(value: any): AgentPart | null {
  const { id, title, state, canStop, parts } = value;
  if (!isText(id) || typeof title !== 'string' || typeof state !== 'string') return null;
  const texts = ['parent', 'description', 'stopReason', 'error', 'folder'].filter((key) => isText(value[key])).map((key) => [key, value[key]]);
  return { type: 'agent', id, title, state, ...Object.fromEntries(texts), ...(canStop === true ? { canStop } : {}), parts: readList(parts, readPart), ...shortened(value) };
}

const readList = (value: unknown, read: (part: any) => MessagePart | null): MessagePart[] =>
  (Array.isArray(value) ? value : []).map(read).filter((part) => part !== null);

/** Parts from a file or another process. One that DRAM does not know is left out, and the others stay. */
export const readParts = (value: unknown): MessagePart[] => readList(value, (part) => (part?.type === 'agent' ? readAgent(part) : readPart(part)));
