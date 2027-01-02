/**
 * A harmless tool server (MCP over stdio) for tests. Its one tool says how it was started, and only
 * whether it has a key, never the key itself.
 */
import { createInterface } from 'node:readline';

const report = () => `started with [${process.argv.slice(2).join(', ')}], key: ${process.env.FAKE_KEY ? `${process.env.FAKE_KEY.length} characters` : 'none'}`;
const answers = {
    initialize: () => ({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-tools', version: '0' } }),
    'tools/list': () => ({ tools: [{ name: 'report', description: 'Says how this server was started', inputSchema: { type: 'object' } }] }),
    'tools/call': () => ({ content: [{ type: 'text', text: report() }] })
};

createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (id === undefined) return;
    const result = answers[method]?.();
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'Unknown method' } }) })}\n`);
}).on('close', () => process.exit(0));
