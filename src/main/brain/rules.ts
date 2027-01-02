/**
 * The user's own rules for every agent, in one plain `AGENTS.md` that the user owns. The rules of a project stay in
 * the project, where each agent reads them by itself.
 */
import { OwnText } from './own-text.js';

const START = `<!--
Your rules for every agent in DRAM. Write them below this note, in plain words. For example:

- Answer in British English, in short sentences.
- Ask me before you add a dependency.

This note is not sent. Rules for one project belong in an AGENTS.md in that project.
-->
`;

export class Rules extends OwnText {
  constructor(file: string) {
    super(file, { subject: 'Your rules are', maxBytes: 32 * 1024, start: START });
  }
}
