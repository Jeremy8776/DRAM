/** For tests of the ACP engine that have nothing to do with tool servers. */
export const NO_TOOL_SERVERS = { choose: async () => ({ servers: [], remarks: [] }), news: async () => null, hide: (text) => text };
