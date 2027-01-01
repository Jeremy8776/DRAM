/** An ACP engine with a fake agent behind it: real processes and real protocol, no model and no network. */
import { once, EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AcpBackend } from '../../runtime/main/engine/backends/acp-backend.js';
import { NO_TOOL_SERVERS } from './no-tool-servers.mjs';

export const AGENT = fileURLToPath(new URL('./fake-acp-agent.mjs', import.meta.url));

/** `onSend` also hears everything that goes to the interface. */
export function setup(t, { options = {}, saved = {}, askUser = async () => null, usageField = 'total', agent = {}, onSend = () => { }, ...deps } = {}) {
    const bus = new EventEmitter();
    const sent = [];
    const titles = [];
    const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: process.execPath, args: [AGENT], usageField, ...agent }, {
        send: (channel, data) => { sent.push([channel, data]); onSend(channel, data); bus.emit('sent'); },
        askUser,
        getStartFolder: async () => tmpdir(),
        getWorkingFolder: async () => path.dirname(AGENT),
        folderGuard: { allow: async () => true },
        toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: (key) => saved[key] ?? null, ids: () => Object.values(saved), set: async (key, id) => { saved[key] = id; } },
        nameChat: (...title) => titles.push(title),
        lateQuietMs: 300,
        env: { ...process.env, FAKE_ACP: JSON.stringify(options) },
        version: '0.0.0',
        debugLog: () => { },
        ...deps
    });
    t.after(() => backend.shutdown());

    const chats = (runId) => sent.map(([, data]) => data).filter((data) => data.event === 'chat' && data.payload.runId === runId).map((data) => data.payload);
    const until = async (find) => {
        for (;;) {
            const found = find();
            if (found) return found;
            await once(bus, 'sent', { signal: AbortSignal.timeout(20_000) });
        }
    };
    const request = (method, params = {}) => new Promise((resolve, reject) => {
        backend.executeRequest({ type: 'req', id: '1', method, params }, (ok, data, error) => resolve({ ok, data, error })).catch(reject);
    });
    const end = (runId) => until(() => chats(runId).find((payload) => payload.state !== 'delta'));
    const post = (message, runId = message, sessionKey = 'main', extra = {}) => request('chat.send', { sessionKey, message, idempotencyKey: runId, ...extra });
    const chat = async (...args) => { await post(...args); return end(args[1] ?? args[0]); };
    const infos = () => sent.map(([, data]) => data).filter((data) => data.event === 'session').map((data) => data.payload.info);
    return { backend, sent, saved, titles, infos, chats, until, request, end, post, chat };
}
export const textOf = (payload) => payload.message.content[0].text;
