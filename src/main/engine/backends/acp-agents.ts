/**
 * The ACP agents DRAM offers. Adding one is adding a line: the adapter is the same for all of them.
 * Add an agent only after a real chat has worked through it.
 */
export interface AcpAgent {
  /** Saved as the user's choice, so do not change it later. */
  id: string;
  name: string;
  /** Program name, looked up on the user's PATH. */
  command: string;
  args: string[];
}

export const ACP_AGENTS: AcpAgent[] = [
  { id: 'hermes', name: 'Hermes', command: 'hermes', args: ['acp'] }
];
