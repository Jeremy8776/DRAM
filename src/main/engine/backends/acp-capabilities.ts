/**
 * What DRAM tells every ACP agent about itself. Some agents send a kind of news only to a client that asks for it here.
 *
 * Invariant: a kind of news is asked for only when DRAM has a place to show it. Asking for it and then leaving it out
 * would hide it from the user, because the agent no longer says it in the chat itself.
 * https://agentclientprotocol.com/protocol/v1/initialization
 */

/** DRAM gives the agent no files and no terminal of its own. The rest says which news DRAM can show. */
export const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  plan: {},
  subagents: {},
  session: { configOptions: { boolean: {} }, tokenUsage: {}, notices: {}, compaction: {} }
};
