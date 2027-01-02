/**
 * The plan that a lead writes: a code block with the word "team" that holds a list of tasks. Any agent that writes text
 * can do that. Also how an agent says that its task is done. Pure.
 *
 * Invariant: a plan that DRAM cannot run as it is gives a reason, and never a part of itself.
 */
import { MAX_TASK_DETAILS, MAX_TASK_TITLE, MAX_TASKS } from './types/teams.js';
import type { PlannedTask } from './types/teams.js';

const BLOCK = /^[ \t]*(`{3,})[ \t]*team[ \t]*\r?\n([^]*?)^[ \t]*\1[ \t]*$/gim;
const REPORT = /^[^\p{L}\n]*TEAM:[*_\s]*(done|stuck)\b[*_\s.:,–—-]*(.*)$/gimu;
/** Marks that are not seen could make a task say something else than the user reads. Line ends and tabs are fine. */
const HIDDEN = /[^\P{C}\n\t]/gu;
const MAX_SUMMARY = 400;

const clean = (value: unknown, max: number): string => String(value ?? '').replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim().slice(0, max);
const short = (text: string, max = MAX_SUMMARY): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** What keeps DRAM from running these tasks, or null. */
export function problemOf(tasks: PlannedTask[], workers: string[]): string | null {
  if (tasks.length === 0) return 'There is no task yet.';
  if (tasks.length > MAX_TASKS) return `A team can have ${MAX_TASKS} tasks at most.`;
  const ids = tasks.map(({ id }) => id);
  if (new Set(ids).size < ids.length) return 'Two tasks have the same id.';
  const nameless = tasks.findIndex(({ title }) => !title.trim());
  if (nameless >= 0) return `Task ${nameless + 1} has no title.`;
  for (const { title, engineId, after } of tasks) {
    if (!workers.includes(engineId)) return `"${title}" has no agent of this team.`;
    if (after.some((id) => !ids.includes(id))) return `"${title}" waits for a task that is not there.`;
  }
  const ready = new Set<string>();
  for (let isNew = true; isNew;) {
    isNew = false;
    for (const { id, after } of tasks) if (!ready.has(id) && after.every((each) => ready.has(each))) { ready.add(id); isNew = true; }
  }
  const stuck = tasks.find(({ id }) => !ready.has(id));
  return stuck ? `"${stuck.title}" would never start, because tasks wait for each other.` : null;
}

/** The last plan in a reply. Null when there is none. `agents` are the ones that may get a task. */
export function readPlan(reply: string, agents: { id: string; name: string }[]): { tasks: PlannedTask[] } | { problem: string } | null {
  const block = [...reply.matchAll(BLOCK)].at(-1)?.[2];
  if (block === undefined) return null;
  let list: any;
  try {
    list = JSON.parse(block);
  } catch {
    return { problem: 'The plan is not written in a way that DRAM can read.' };
  }
  if (!Array.isArray(list) || list.some((each) => typeof each !== 'object' || each === null)) return { problem: 'The plan is not a list of tasks.' };
  const tasks = list.map((each, at): PlannedTask => {
    const wanted = clean(each.agent, 200).toLowerCase();
    // An agent that is not in the team does not stop the plan, because the user sees who gets what.
    const agent = agents.find(({ id, name }) => [id, name].some((word) => word.toLowerCase() === wanted)) ?? agents[at % agents.length];
    return {
      id: clean(each.id, 40) || String(at + 1),
      title: clean(each.title, MAX_TASK_TITLE).replace(/\s+/g, ' '),
      details: clean(each.details, MAX_TASK_DETAILS),
      engineId: agent?.id ?? '',
      after: Array.isArray(each.after) ? [...new Set<string>(each.after.map((id: unknown) => clean(id, 40)))] : []
    };
  });
  const problem = problemOf(tasks, agents.map(({ id }) => id));
  return problem ? { problem } : { tasks };
}

/** What an agent says of its task in its last lines. Null when it says nothing about it. */
export function readReport(reply: string): { isDone: boolean; summary: string } | null {
  const [, word, rest] = [...reply.matchAll(REPORT)].at(-1) ?? [];
  return word ? { isDone: word.toLowerCase() === 'done', summary: short(rest.replace(/[*_]+$/, '').trim()) } : null;
}

/** The last thing that a reply says, for an agent that gave no report. */
export function lastWords(reply: string): string {
  return short(reply.trim().split(/\n{2,}/).at(-1)?.replace(/\s+/g, ' ').trim() ?? '');
}
