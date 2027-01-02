/**
 * What the engine's own log says that its events do not: why a chat got no answer, and what is wrong with the engine.
 * Reads line by line. Pure, apart from what it remembers of the lines before.
 *
 * Invariant: a failure names its chat whenever the log did, so that it ends the wait in that chat and in no other.
 */

import { stripVTControlCharacters } from 'util';

const LANE = /lane task error: lane=session:(\S+)/;
const FAILED = /Embedded agent failed before reply:\s*(.+)/;

/** What the user can do something about. Each one is told once, until the engine starts again. */
const PROBLEMS = [
  {
    id: 'whatsapp-signed-out', line: /WhatsApp session logged out/i,
    text: 'WhatsApp signed DRAM out, so no messages come in or go out. Link it again in Settings, under Connections.'
  },
  {
    id: 'local-models-off', line: /Failed to discover Ollama models/i, isLocal: true,
    text: 'Ollama does not answer, and new chats use one of its models. Start Ollama, or pick another model in Settings.'
  }
];

export const isLocalModel = (id) => /^ollama\//i.test(String(id || ''));

/**
 * @param {{ getModel(): string | undefined, onFailure(failure: { sessionKey?: string, errorMessage: string }): void,
 *   onProblem(problem: { id: string, text: string }): void }} hooks
 */
export function createLogReader({ getModel, onFailure, onProblem }) {
  let lane;
  const told = new Set();
  return (text) => {
    for (const line of stripVTControlCharacters(String(text)).split(/\r?\n/)) {
      lane = LANE.exec(line)?.[1] ?? lane;
      const errorMessage = FAILED.exec(line)?.[1].trim();
      if (errorMessage) {
        onFailure({ ...(lane ? { sessionKey: lane } : {}), errorMessage });
        lane = undefined;
      }
      for (const { id, line: words, text: says, isLocal } of PROBLEMS) {
        if (told.has(id) || !words.test(line) || (isLocal && !isLocalModel(getModel()))) continue;
        told.add(id);
        onProblem({ id, text: says });
      }
    }
  };
}
