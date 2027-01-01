/**
 * A small ACP agent for tests. It speaks the real protocol over stdio and uses no model or network.
 * The prompt's first word picks what it does. FAKE_ACP (JSON) changes how it starts.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const options = JSON.parse(process.env.FAKE_ACP || '{}');
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } });
const say = (sessionId, text, messageId) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId });

const waiting = new Map();
const cancels = new Map();
let nextId = 1;
let prompts = 0;
const opened = [];
/** What a real agent offers: changing the model also changes the thinking levels. */
const levels = { small: ['off'], large: ['off', 'deep'] };
const config = { model: 'small', level: 'off', ask: true };
const pick = (id, category, values) => ({ id, name: id, category, type: 'select', currentValue: config[id], options: values.map((value) => ({ value, name: value.toUpperCase() })) });
const configOptions = () => [
    pick('model', 'model', ['small', 'large']), pick('level', 'thought_level', levels[config.model]),
    { id: 'ask', name: 'Ask first', type: 'boolean', currentValue: config.ask }
];
const setup = (sessionId) => {
    // Right after the answer, in the same piece of output.
    if (options.info) queueMicrotask(() => process.nextTick(() => update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'plan', description: 'Make a plan' }] })));
    return options.info ? { configOptions: configOptions() } : options.setup ?? {};
};
const ask = (method, params) => new Promise((resolve) => {
    const id = `agent-${nextId++}`;
    waiting.set(id, resolve);
    send({ id, method, params });
});

const askPermission = (sessionId) => ask('session/request_permission', {
    sessionId,
    toolCall: { toolCallId: 't1', title: 'Delete files', kind: 'execute', rawInput: { command: 'rm -rf build' } },
    options: [
        { optionId: 'always', name: 'Always', kind: 'allow_always' },
        { optionId: 'once', name: 'Once', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' }
    ]
});

const behaviours = {
    async hello(sessionId) {
        say(sessionId, 'Hi ');
        say(sessionId, 'there');
        // Running totals. As with a real agent, 90 more tokens per turn are cache writes, which only the total shows.
        prompts++;
        return { stopReason: 'end_turn', usage: { inputTokens: 10 * prompts, outputTokens: 2 * prompts, totalTokens: 102 * prompts } };
    },
    async echo(sessionId, prompt) {
        say(sessionId, JSON.stringify(prompt));
        return { stopReason: 'end_turn' };
    },
    async permission(sessionId) {
        say(sessionId, JSON.stringify(await askPermission(sessionId)));
        return { stopReason: 'end_turn' };
    },
    async file(sessionId) {
        say(sessionId, JSON.stringify(await ask('fs/read_text_file', { sessionId, path: '/secret' })));
        return { stopReason: 'end_turn' };
    },
    async wait(sessionId) {
        say(sessionId, 'waiting');
        await new Promise((resolve) => cancels.set(sessionId, resolve));
        return { stopReason: 'cancelled' };
    },
    async 'wait-permission'(sessionId) {
        const answer = await askPermission(sessionId);
        process.stderr.write(`answer:${JSON.stringify(answer)}\n`);
        return { stopReason: 'cancelled' };
    },
    async where(sessionId) {
        say(sessionId, JSON.stringify({ started: process.cwd(), opened }));
        return { stopReason: 'end_turn' };
    },
    async pid(sessionId) {
        say(sessionId, String(process.pid));
        return { stopReason: 'end_turn' };
    },
    async deaf() { return new Promise(() => { }); },
    // Ends its turn, and then goes on with work that it had left running.
    async late(sessionId) {
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'bg', title: 'Long build', status: 'in_progress' });
        say(sessionId, 'Started');
        setTimeout(() => {
            update(sessionId, { sessionUpdate: 'session_info_update', title: 'The  long\nbuild' });
            update(sessionId, { sessionUpdate: 'usage_update', used: 500, size: 2000 });
            update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'bg', status: 'completed' });
            say(sessionId, 'The build ');
            say(sessionId, 'is done');
        }, 50);
        return { stopReason: 'end_turn' };
    },
    async 'late-after-stop'(sessionId) {
        say(sessionId, 'working');
        await new Promise((resolve) => cancels.set(sessionId, resolve));
        setTimeout(() => { say(sessionId, 'too late'); update(sessionId, { sessionUpdate: 'session_info_update', title: 'Stopped' }); }, 50);
        return { stopReason: 'cancelled' };
    },
    async crash() {
        process.stderr.write('out of memory\n');
        process.exit(3);
    },
    async child(sessionId) {
        const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
        say(sessionId, String(child.pid));
        return { stopReason: 'end_turn' };
    },
    // Starts a program that opens the input it inherits, as git does, while the agent waits for its next message.
    async inherit(sessionId) {
        const child = spawn(process.execPath, ['-e', 'process.stdin; process.exit()'], { stdio: ['inherit', 'ignore', 'ignore'] });
        const code = await new Promise((resolve) => child.on('exit', resolve));
        say(sessionId, `exit ${code}`);
        return { stopReason: 'end_turn' };
    }
};

const methods = {
    initialize: () => ({
        protocolVersion: options.protocolVersion ?? 1,
        agentCapabilities: options.capabilities ?? { loadSession: true, promptCapabilities: { image: true } },
        authMethods: []
    }),
    'session/new': ({ cwd }) => {
        opened.push(cwd);
        if (options.auth) throw Object.assign(new Error('Authentication required'), { code: -32000 });
        const sessionId = `s${nextId++}-${process.pid}`;
        return { sessionId, ...setup(sessionId) };
    },
    'session/load': ({ sessionId, cwd }) => {
        opened.push(cwd);
        if (options.forgetful) return null;
        update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Earlier question' } });
        say(sessionId, 'Earlier ');
        say(sessionId, 'answer');
        if (options.info) update(sessionId, { sessionUpdate: 'session_info_update', title: 'Earlier title' });
        // The end of a replay, which some agents send after their answer.
        if (options.slowReplay) setTimeout(() => say(sessionId, 'Earlier answer'), 20);
        return setup(sessionId);
    },
    'session/set_config_option': ({ configId, value }) => {
        config[configId] = value;
        if (configId === 'model') config.level = levels[value].at(-1);
        return { configOptions: configOptions() };
    },
    'session/set_mode': () => ({}),
    'session/prompt': ({ sessionId, prompt }) => behaviours[prompt[0].text.split(' ')[0]](sessionId, prompt)
};

createInterface({ input: process.stdin }).on('line', async (line) => {
    const { id, method, params, result, error } = JSON.parse(line);
    if (!method) return waiting.get(id)?.(result ?? { error });
    if (method === 'session/cancel') return cancels.get(params.sessionId)?.();
    try {
        send({ id, result: await methods[method](params) });
    } catch (err) {
        send({ id, error: { code: err.code ?? -32603, message: err.message } });
    }
}).on('close', () => { if (!options.stubborn) process.exit(0); });
if (options.stubborn) setInterval(() => { }, 1000);
if (options.noise) process.stdout.write('Welcome to the fake agent\n');
