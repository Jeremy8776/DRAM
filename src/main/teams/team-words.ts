/** What DRAM tells the agents of a team. Pure. */
import { MAX_TASKS } from '../../shared/types/teams.js';
import type { Team, TeamTask } from '../../shared/types/teams.js';

const SHAPE = `\`\`\`\`team
[
  { "id": "a", "title": "Short title", "details": "All that the agent must know and do, and how to see that it is done.", "agent": "NAME", "after": [] },
  { "id": "b", "title": "Another one", "details": "...", "agent": "NAME", "after": ["a"] }
]
\`\`\`\``;

const quote = (text: string) => text.split('\n').map((line) => `> ${line}`).join('\n');

export const planText = (goal: string, agents: string[], limit: number): string => `You lead a team of agents. This is the user's goal:

${quote(goal)}

Look at the project in your folder first. Then split the goal into tasks. Do not do the work yourself, and change no file.

Rules for the plan:
- At most ${MAX_TASKS} tasks, and no more than the goal needs. One task is fine when the work cannot be split.
- Up to ${limit} agents work at the same time, each in its own copy of the project. Two tasks that run at the same time must not change the same file. If they must, let one wait for the other with "after".
- Each agent sees only its own task, and a short report of the tasks that it waited for. So write everything that it needs in "details".
- The agents are: ${agents.join(', ')}.

End your reply with the plan, as a list in JSON, in a code block exactly like this:

${SHAPE}

The user reads the plan, and can change it, before anything starts.`;

function earlier(team: Team, task: TeamTask): string {
  const before = team.tasks.filter(({ id }) => task.after.includes(id));
  return before.length === 0 ? '' : `\nThese tasks are done, and their changes are in your folder already:\n${before.map(({ title, summary }) => `- ${title}${summary ? `: ${summary}` : ''}`).join('\n')}\n`;
}

function others(team: Team, task: TeamTask): string {
  const rest = team.tasks.filter(({ id }) => id !== task.id && !task.after.includes(id));
  return rest.length === 0 ? '' : `\nOther agents do these. Leave them alone:\n${rest.map(({ title }) => `- ${title}`).join('\n')}\n`;
}

export const taskText = (team: Team, task: TeamTask): string => `You are one agent of a team. This is the goal of the whole team:

${quote(team.goal)}

Your task is: ${task.title}
${task.details ? `\n${task.details}\n` : ''}${earlier(team, task)}${others(team, task)}
Work only in your own folder. It is a copy of the project, and DRAM puts your changes together with those of the others. Do not commit, and do not change what your task does not need.

When you are finished, end your last reply with one line:
TEAM: done - what you did, in one sentence
If you cannot finish without the user, end it with this line instead:
TEAM: stuck - what you need`;

export const reviewText = (team: Team): string => `All tasks of the team are done, and their changes are together in your folder. This was the goal:

${quote(team.goal)}

What the agents said:
${team.tasks.map(({ title, summary }) => `- ${title}: ${summary || 'no report'}`).join('\n')}

Check the whole against the goal. See that the parts fit together, and run the tests of the project if it has any. Mend what is broken between the parts. Do not add anything new, and do not commit.

Then tell the user in a few lines what was made, what you mended, and what is still open.`;

export const changedByTwo = (files: string[]): string => `Another task changed the same ${files.length === 1 ? 'file' : 'files'}: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}. Try again, and the agent starts from the newest work.`;
