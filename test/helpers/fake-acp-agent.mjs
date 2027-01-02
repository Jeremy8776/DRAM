/**
 * A small ACP agent for tests. It speaks the real protocol over stdio and uses no model or network.
 * The prompt's first word picks what it does. FAKE_ACP (JSON) changes how it starts.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { planBehaviours } from './fake-acp-plans.mjs';
import { replaySubagent, subagentBehaviours } from './fake-acp-subagents.mjs';

const options = JSON.parse(process.env.FAKE_ACP || '{}');
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } });
const say = (sessionId, text, messageId) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId });

const waiting = new Map();
const cancels = new Map();
let nextId = 1;
let prompts = 0;
const opened = [];
/** Makes the memory shorter. The last part of the summary comes only when `finish` is called. */
const compact = (sessionId, compactionId) => {
    if (!client.session?.compaction) throw new Error('DRAM did not ask for compaction');
    const chunk = (text) => update(sessionId, { sessionUpdate: 'compaction_summary_chunk', compactionId, content: { type: 'text', text } });
    chunk('## Kept\n\nThe user ');
    update(sessionId, { sessionUpdate: 'compaction_update', compactionId, status: 'in_progress' });
    chunk('mends ');
    return () => {
        chunk('a **door**.');
        update(sessionId, { sessionUpdate: 'compaction_update', compactionId, status: 'completed' });
    };
};
/** The tool servers that each session was given. */
const given = new Map();
/** Where each session works. */
const folders = new Map();
/** What each session was told beside its messages. */
const told = new Map();
/** What a real agent offers: changing the model also changes the thinking levels. */
const levels = { small: ['off'], large: ['off', 'deep'] };
const config = { model: 'small', level: 'off', ask: true, mode: 'careful', ...options.config };
/** From `initialize`. An agent may send on/off options only to a client that can show them. */
let hasSwitches = false;
let takesTokens = false;
/** An agent must not send these to a client that did not ask for them. */
let client = {};
const notice = (sessionId, title, { severity = 'warning', description } = {}) => {
    if (!client.session?.notices) throw new Error('DRAM did not ask for notices');
    update(sessionId, { sessionUpdate: 'notice', severity, title, description });
};
const modes = [
    { value: 'careful', name: 'Careful', description: 'Asks before every change.' },
    { value: 'free', name: 'Free', description: 'Changes files and runs commands without asking.' }
];
const commands = [{ name: 'plan', description: 'Make a plan' }, { name: 'web', description: 'Search the web', input: { hint: 'what to search for' } }];
const pick = (id, category, values) => ({ id, name: id, category, type: 'select', currentValue: config[id], options: values.map((value) => ({ value, name: value.toUpperCase() })) });
const configOptions = () => [
    pick('model', 'model', ['small', 'large']), pick('level', 'thought_level', levels[config.model]),
    ...(hasSwitches ? [{ id: 'ask', name: 'Ask first', type: 'boolean', currentValue: config.ask }] : []),
    ...(options.modes ? [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: config.mode, options: modes }] : [])
];
const setup = (sessionId) => {
    // Right after the answer, in the same piece of output.
    if (options.info) queueMicrotask(() => process.nextTick(() => update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: commands })));
    return options.info ? { configOptions: configOptions() } : options.setup ?? {};
};
const ask = (method, params) => new Promise((resolve) => {
    const id = `agent-${nextId++}`;
    waiting.set(id, resolve);
    send({ id, method, params });
});

/** Starts a local tool server as a real agent does, and calls its one tool. */
const callTool = ({ command, args, env }) => new Promise((resolve, reject) => {
    const server = spawn(command, args, { env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) }, stdio: ['pipe', 'pipe', 'inherit'] });
    const write = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    server.on('error', reject);
    createInterface({ input: server.stdout }).on('line', (line) => {
        const { id, result } = JSON.parse(line);
        if (id === 1) {
            write({ method: 'notifications/initialized' });
            write({ id: 2, method: 'tools/call', params: { name: 'report', arguments: {} } });
        } else {
            server.stdin.end();
            resolve(result.content[0].text);
        }
    });
    write({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-agent', version: '0' } } });
});

const askPermission = (sessionId, toolCall = { toolCallId: 't1', title: 'Delete files', kind: 'execute', rawInput: { command: 'rm -rf build' } }) => ask('session/request_permission', {
    sessionId,
    toolCall,
    options: [
        { optionId: 'always', name: 'Always', kind: 'allow_always' },
        { optionId: 'once', name: 'Once', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' }
    ]
});

/** One reply with every kind of work in it. */
const work = (sessionId) => {
    const step = (body) => update(sessionId, body);
    const plan = (...states) => step({ sessionUpdate: 'plan', entries: ['Look', 'Mend'].map((content, i) => ({ content, priority: 'high', status: states[i] })) });
    step({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Where is ' } });
    step({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'the door?' } });
    plan('in_progress', 'pending');
    say(sessionId, 'I will look.', 'm1');
    step({ sessionUpdate: 'tool_call', toolCallId: 'look', title: 'Look around', kind: 'search', status: 'pending', rawInput: { query: 'door' } });
    step({ sessionUpdate: 'tool_call', toolCallId: 'mend', title: 'Mend door.txt', kind: 'edit', status: 'in_progress', locations: [{ path: '/w/door.txt', line: 2 }] });
    step({ sessionUpdate: 'tool_call_update', toolCallId: 'look', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'door.txt' } }] });
    plan('completed', 'in_progress');
    step({ sessionUpdate: 'tool_call_update', toolCallId: 'mend', status: 'completed', content: [{ type: 'diff', path: '/w/door.txt', oldText: 'a\nbroken\n', newText: 'a\nmended\n' }] });
    plan('completed', 'completed');
    say(sessionId, 'Mended.', 'm2');
};

/** Writes files in the session's folder, as JSON of names and content. Null deletes. */
const change = (sessionId, text) => {
    for (const [name, content] of Object.entries(JSON.parse(text))) {
        const file = path.join(folders.get(sessionId), name);
        if (content === null) rmSync(file, { recursive: true });
        else writeFileSync(file, content);
    }
};
const rest = (prompt) => prompt[0].text.slice(prompt[0].text.indexOf(' ') + 1);

/** What the agent does for each message that DRAM sends by itself. */
const nextSteps = new Map();

const behaviours = {
    ...planBehaviours({ update, say, rest, getClient: () => client }),
    ...subagentBehaviours({ update, say, rest, askPermission, cancels, getClient: () => client }),
    // Does the first of a JSON list of prompts now, and each next one when a check of DRAM fails.
    script(sessionId, prompt) {
        nextSteps.set(sessionId, JSON.parse(rest(prompt)));
        return behaviours.DRAM(sessionId);
    },
    DRAM(sessionId) {
        const text = nextSteps.get(sessionId)?.shift() ?? 'hello';
        return behaviours[text.split(' ')[0]](sessionId, [{ type: 'text', text }]);
    },
    async change(sessionId, prompt) {
        change(sessionId, rest(prompt));
        say(sessionId, 'Changed.');
        return { stopReason: 'end_turn' };
    },
    // Says nothing, and works until it is stopped.
    async 'change-wait'(sessionId, prompt) {
        change(sessionId, rest(prompt));
        await new Promise((resolve) => cancels.set(sessionId, resolve));
        return { stopReason: 'cancelled' };
    },
    async 'change-late'(sessionId, prompt) {
        say(sessionId, 'Started.');
        setTimeout(() => {
            change(sessionId, rest(prompt));
            say(sessionId, 'Done now.');
        }, 400);
        return { stopReason: 'end_turn' };
    },
    async work(sessionId) {
        work(sessionId);
        return { stopReason: 'end_turn' };
    },
    // Works without a word until it is stopped.
    async 'work-wait'(sessionId) {
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'slow', title: 'Slow build', kind: 'execute', status: 'in_progress', rawInput: { command: 'make' } });
        await new Promise((resolve) => cancels.set(sessionId, resolve));
        return { stopReason: 'cancelled' };
    },
    async hello(sessionId) {
        say(sessionId, 'Hi ');
        say(sessionId, 'there');
        // Running totals. As with a real agent, 90 more tokens per turn are cache writes, which only the total shows.
        prompts++;
        return { stopReason: 'end_turn', usage: { inputTokens: 10 * prompts, outputTokens: 2 * prompts, totalTokens: 102 * prompts } };
    },
    // Reports each model call, as ACP asks since 1.26. `calls old` also sends the older field.
    async calls(sessionId, [{ text }]) {
        if (!takesTokens) throw new Error('DRAM did not ask for token_usage');
        for (const [inputTokens, outputTokens] of [[100, 5], [200, 10]]) {
            update(sessionId, { sessionUpdate: 'token_usage', usage: { totalTokens: inputTokens + outputTokens, inputTokens, outputTokens, cachedReadTokens: 90 } });
        }
        update(sessionId, { sessionUpdate: 'usage_update', used: 200, size: 1000, cost: { amount: 0.5, currency: 'USD' }, cumulativeUsage: { totalTokens: 9000 } });
        say(sessionId, 'counted');
        return { stopReason: 'end_turn', ...(text.endsWith('old') ? { usage: { inputTokens: 7000, outputTokens: 7000, totalTokens: 14000 } } : {}) };
    },
    // Changes its mode by itself, as an agent does when it leaves a planning mode.
    async switch(sessionId, [{ text }]) {
        config.mode = text.split(' ')[1];
        update(sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions() });
        return { stopReason: 'end_turn' };
    },
    // Takes its first command back.
    async forget(sessionId) {
        update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: commands.slice(1) });
        return { stopReason: 'end_turn' };
    },
    // Says how full its context is.
    async fill(sessionId, [{ text }]) {
        update(sessionId, { sessionUpdate: 'usage_update', used: Number(text.split(' ')[1]), size: 200_000 });
        return { stopReason: 'end_turn' };
    },
    // Says things beside the conversation: in the middle of a reply, twice the same, and after the turn.
    async notice(sessionId) {
        say(sessionId, 'Before');
        notice(sessionId, 'The tool server "maps" did not start', { description: 'It goes on <b>without</b> it.\nTry again later.' });
        notice(sessionId, 'Slow network', { severity: 'info' });
        notice(sessionId, 'The tool server "maps" did not start', { description: 'It goes on <b>without</b> it.\nTry again later.' });
        notice(sessionId, 'The disk is full', { severity: 'error' });
        notice(sessionId, 'Something new', { severity: '_custom', description: null });
        say(sessionId, ' and after.');
        setTimeout(() => notice(sessionId, 'A newer version is there', { severity: 'info' }), 50);
        return { stopReason: 'end_turn' };
    },
    // Makes its memory shorter in the middle of a reply.
    async compact(sessionId) {
        say(sessionId, 'Before.');
        compact(sessionId, 'c1')();
        say(sessionId, 'After.');
        return { stopReason: 'end_turn' };
    },
    // A command that only makes the memory shorter, and says it all at once. The word after it is the state.
    async 'compact-only'(sessionId, prompt) {
        const status = rest(prompt);
        const more = { completed: { summary: [{ type: 'text', text: 'All of it.' }] }, failed: { error: 'The model is busy' } }[status];
        update(sessionId, { sessionUpdate: 'compaction_update', compactionId: `only-${status}`, status, ...more });
        return { stopReason: 'end_turn' };
    },
    // Goes on with it after the turn. Then it starts another one by itself.
    async 'compact-late'(sessionId) {
        say(sessionId, 'Bye.');
        const finish = compact(sessionId, 'c2');
        setTimeout(() => { finish(); compact(sessionId, 'c3')(); }, 100);
        return { stopReason: 'end_turn' };
    },
    // Says the rest of the prompt, word for word. `work-say` does some work first.
    async say(sessionId, prompt) {
        say(sessionId, rest(prompt));
        return { stopReason: 'end_turn' };
    },
    async 'work-say'(sessionId, prompt) {
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'look', title: 'Look', kind: 'search', status: 'completed' });
        return behaviours.say(sessionId, prompt);
    },
    '/plan': (sessionId, prompt) => behaviours.echo(sessionId, prompt),
    '/web': (sessionId, prompt) => behaviours.echo(sessionId, prompt),
    async echo(sessionId, prompt) {
        say(sessionId, JSON.stringify(prompt));
        return { stopReason: 'end_turn' };
    },
    async permission(sessionId) {
        say(sessionId, JSON.stringify(await askPermission(sessionId)));
        return { stopReason: 'end_turn' };
    },
    // Asks before it writes a file, as JSON of names and content, and obeys.
    async 'ask-change'(sessionId, prompt) {
        const files = JSON.parse(rest(prompt));
        const { outcome } = await askPermission(sessionId, {
            toolCallId: 'e1', title: `Edit ${Object.keys(files)}`, kind: 'edit', content: Object.entries(files).map(([path, newText]) => ({ type: 'diff', path, oldText: null, newText }))
        });
        if (outcome.optionId && outcome.optionId !== 'no') change(sessionId, rest(prompt));
        say(sessionId, JSON.stringify(outcome));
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
    async tools(sessionId) {
        say(sessionId, JSON.stringify(given.get(sessionId)));
        return { stopReason: 'end_turn' };
    },
    // The same in base64, so that a test can see a value that DRAM takes out of what an agent says.
    async 'tools-coded'(sessionId) {
        say(sessionId, Buffer.from(JSON.stringify(given.get(sessionId))).toString('base64'));
        return { stopReason: 'end_turn' };
    },
    async 'use-tools'(sessionId) {
        const servers = given.get(sessionId).filter(({ type }) => !type);
        say(sessionId, (await Promise.all(servers.map(callTool))).join(' ') || 'no tools');
        return { stopReason: 'end_turn' };
    },
    // Says what is in an environment variable, whole or in pieces, or as its last words.
    async variable(sessionId, prompt) {
        const value = process.env[rest(prompt)] ?? '';
        say(sessionId, `${value.length} characters: ${value}`);
        return { stopReason: 'end_turn' };
    },
    async 'variable-pieces'(sessionId, prompt) {
        for (const letter of process.env[rest(prompt)]) say(sessionId, letter);
        return { stopReason: 'end_turn' };
    },
    async 'variable-crash'(sessionId, prompt) {
        process.stderr.write(`bad key ${process.env[rest(prompt)]}\n`);
        process.exit(3);
    },
    async pid(sessionId) {
        say(sessionId, String(process.pid));
        return { stopReason: 'end_turn' };
    },
    /** Everything it was told: by the client, and in each block of this message. */
    async told(sessionId, prompt) {
        say(sessionId, JSON.stringify({ system: told.get(sessionId) ?? null, prompt: prompt.map(({ text }) => text) }));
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
    initialize: ({ clientCapabilities }) => {
        client = clientCapabilities;
        hasSwitches = Boolean(clientCapabilities.session?.configOptions?.boolean);
        takesTokens = Boolean(clientCapabilities.session?.tokenUsage);
        if (options.silent) return new Promise(() => { });
        if (options.crash) {
            process.stderr.write('loading\nno licence file\n');
            process.exit(3);
        }
        return {
            protocolVersion: options.protocolVersion ?? 1,
            agentCapabilities: options.capabilities ?? { ...(options.list ? { sessionCapabilities: { list: {} } } : {}), loadSession: true, promptCapabilities: { image: true } },
            ...(options.agentInfo ? { agentInfo: options.agentInfo } : {}),
            authMethods: options.authMethods ?? []
        };
    },
    authenticate: ({ methodId }) => {
        if (options.refuses) throw new Error('The page was closed');
        if (options.waits) return new Promise(() => { });
        options.authState = methodId ? 'authenticated' : 'unauthenticated';
        return {};
    },
    'auth/status': () => ({ state: options.authState, accounts: [{ label: 'Plan', email: 'someone@example.com' }] }),
    'session/new': ({ cwd, mcpServers, systemPrompt }) => {
        opened.push(cwd);
        if (options.auth) throw Object.assign(new Error('Authentication required'), { code: -32000 });
        // A careless agent, that puts what it was given in its error.
        if (options.blabs) throw new Error(`Cannot use ${JSON.stringify(mcpServers)}`);
        const sessionId = `s${nextId++}-${process.pid}`;
        given.set(sessionId, mcpServers);
        told.set(sessionId, systemPrompt);
        folders.set(sessionId, cwd);
        return { sessionId, ...setup(sessionId) };
    },
    'session/load': ({ sessionId, cwd, mcpServers, systemPrompt }) => {
        opened.push(cwd);
        given.set(sessionId, mcpServers);
        told.set(sessionId, systemPrompt);
        folders.set(sessionId, cwd);
        if (options.forgetful) return null;
        update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Earlier question' } });
        say(sessionId, 'Earlier ');
        say(sessionId, 'answer');
        if (options.worked) {
            update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'work' } });
            work(sessionId);
        }
        if (options.compacted) {
            update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'compact' } });
            say(sessionId, 'Before.');
            compact(sessionId, 'c1')();
            say(sessionId, 'After.');
        }
        if (options.subagents) {
            const tellNow = replaySubagent({ update, say, getClient: () => client }, sessionId);
            // Right after the answer, in the same piece of output.
            if (options.subagents === 'alive') queueMicrotask(() => process.nextTick(tellNow));
        }
        if (options.info) update(sessionId, { sessionUpdate: 'session_info_update', title: 'Earlier title' });
        if (options.notice) notice(sessionId, options.notice);
        // The end of a replay, which some agents send after their answer.
        if (options.slowReplay) setTimeout(() => say(sessionId, 'Earlier answer'), 20);
        return setup(sessionId);
    },
    // Gives every chat it has, two at a time. It does not look at the folder, as a careless agent would not.
    'session/list': ({ cursor = '0' }) => {
        const next = Number(cursor) + 2;
        return { sessions: options.list.slice(Number(cursor), next), ...(next < options.list.length || options.endless ? { nextCursor: String(options.endless ? 0 : next) } : {}) };
    },
    'session/resume': ({ sessionId, mcpServers }) => {
        given.set(sessionId, mcpServers);
        return setup(sessionId);
    },
    'session/set_config_option': ({ configId, value }) => {
        if (options.refuses === value) throw new Error(`"${value}" is not in your plan`);
        config[configId] = value;
        if (configId === 'model') config.level = levels[value].at(-1);
        return { configOptions: configOptions() };
    },
    'session/set_mode': () => ({}),
    'session/prompt': ({ sessionId, prompt }) => (behaviours[prompt[0].text.split(' ')[0]] ?? behaviours.echo)(sessionId, prompt)
};

createInterface({ input: process.stdin }).on('line', async (line) => {
    const { id, method, params, result, error } = JSON.parse(line);
    if (options.log) appendFileSync(options.log, `${process.pid} ${method}\n`);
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
