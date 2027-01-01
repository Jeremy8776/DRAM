/** What the fake agent does with subagents. A subagent's id is the id of its chat with a letter, such as `s1-c`. */
import path from 'node:path';

const text = (words) => ({ type: 'text', text: words });
const done = { stopReason: 'end_turn' };
const ended = (stopReason, more = {}) => ({ state: 'idle', stopReason, ...more });
export const OTHER_FOLDER = process.platform === 'win32' ? 'C:\\w\\other' : '/w/other';

export const subagentTools = ({ update, say, getClient }) => {
    /** News about a subagent, on the session that started it. */
    const about = (parent, id, fields) => {
        // An agent must not send these to a client that did not ask for them.
        if (!getClient().subagents) throw new Error('DRAM did not ask for subagents');
        update(parent, { sessionUpdate: 'subagent_update', sessionId: id, ...fields });
    };
    const tell = (parent, id, words, messageId = 'm1') => update(id, { sessionUpdate: 'session_message', messageId, senderSessionId: parent, recipientSessionId: id, content: [text(words)] });
    const tool = (id, toolCallId, fields) => update(id, { sessionUpdate: 'tool_call', toolCallId, kind: 'execute', status: 'completed', ...fields });
    /** One subagent that does all it was told. */
    const work = (parent, id, { title = 'Tester', cancel = {} } = {}) => {
        about(parent, id, { title, description: 'Finds broken doors.', capabilities: { cancel } });
        tell(parent, id, 'Test the **door**.');
        about(parent, id, { state: { state: 'running' } });
        say(id, 'I look ');
        say(id, 'now.');
        tool(id, 't1', { title: 'Push the door', rawInput: { command: 'push door' } });
        say(id, 'It is stuck.');
    };
    return { about, tell, tool, work };
};

export const subagentBehaviours = (base) => {
    const { update, say, rest, askPermission, cancels } = base;
    const { about, tell, tool, work } = subagentTools(base);
    const stopped = (id) => new Promise((resolve) => cancels.set(id, resolve));
    return {
        // One subagent that starts another one, with every kind of news. Both are done before the turn is.
        async sub(sessionId) {
            const [child, deep] = [`${sessionId}-c`, `${sessionId}-d`];
            say(sessionId, 'I ask a tester.');
            work(sessionId, child);
            about(child, deep, { title: 'Oiler', cwd: OTHER_FOLDER, state: { state: 'running' } });
            update(deep, { sessionUpdate: 'agent_thought_chunk', content: text('Which oil?') });
            tool(deep, 't1', { title: 'Oil it', kind: 'edit', content: [{ type: 'diff', path: path.join(OTHER_FOLDER, 'door.txt'), oldText: 'dry\n', newText: 'oiled\n' }] });
            update(deep, { sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'p', content: '# Oil plan' } });
            update(deep, { sessionUpdate: 'notice', severity: 'warning', title: 'The can is nearly empty' });
            update(deep, { sessionUpdate: 'usage_update', used: 7, size: 8, cost: { amount: 99, currency: 'USD' } });
            update(deep, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'deep', description: 'Not for the user' }] });
            about(child, deep, { state: ended('error', { error: { code: 1, message: 'No oil left' } }) });
            say(child, 'It opens.');
            about(sessionId, child, { state: ended('end_turn') });
            update(sessionId, { sessionUpdate: 'session_message', messageId: 'back', senderSessionId: child, recipientSessionId: sessionId, content: [text('Done')] });
            update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Wait for the tester', status: 'completed', content: [{ type: 'session', sessionId: child }, { type: 'session', sessionId: 'gone' }] });
            say(sessionId, 'The tester is done.');
            return done;
        },
        // The same subagent gets more work, in each turn that says so.
        async 'sub-more'(sessionId) {
            const child = `${sessionId}-c`;
            tell(sessionId, child, 'Once more.', 'm2');
            about(sessionId, child, { state: { state: 'running' } });
            say(child, 'Again.');
            about(sessionId, child, { state: ended('end_turn') });
            say(sessionId, 'Asked again.');
            return done;
        },
        // Ends its turn while the subagent works. Then the subagent ends, and the agent reports.
        async 'sub-late'(sessionId) {
            const child = `${sessionId}-c`;
            work(sessionId, child);
            say(sessionId, 'It works on.');
            setTimeout(() => say(child, ' Nearly.'), 700);
            setTimeout(() => {
                about(sessionId, child, { state: ended('end_turn') });
                say(sessionId, 'It is done now.');
            }, 800);
            return done;
        },
        // Works until it is stopped, also after the turn. The word after it can be `fixed`: DRAM may not stop that one.
        async 'sub-wait'(sessionId, prompt) {
            const child = `${sessionId}-c`;
            work(sessionId, child, { cancel: rest(prompt) === 'fixed' ? null : {} });
            say(sessionId, 'It works on.');
            void stopped(child).then(() => {
                say(child, 'Stopping.');
                about(sessionId, child, { state: ended('cancelled') });
            });
            return done;
        },
        // The subagent asks after the turn, and says what the answer was. Then the agent itself asks.
        async 'sub-ask'(sessionId, prompt) {
            const child = `${sessionId}-c`;
            work(sessionId, child);
            about(sessionId, child, { cwd: OTHER_FOLDER });
            tool(child, 'rm', { title: 'Delete files', status: 'pending', rawInput: { command: 'rm -rf door' } });
            setTimeout(async () => {
                say(child, JSON.stringify((await askPermission(child, { toolCallId: 'rm' })).outcome));
                about(sessionId, child, { state: ended('end_turn') });
                if (rest(prompt) === 'both') say(sessionId, JSON.stringify((await askPermission(sessionId)).outcome));
            }, 50);
            return done;
        },
        // News about sessions that are not what it says.
        async 'sub-odd'(sessionId) {
            const [child, deep] = [`${sessionId}-c`, `${sessionId}-d`];
            say('unknown', 'Nobody knows me.');
            about(sessionId, sessionId, { title: 'Itself' });
            about(sessionId, child, {});
            about(child, deep, { title: 'Deep' });
            about(deep, child, { title: 'Moved' });
            about(sessionId, deep, { title: 'Moved' });
            about(deep, sessionId, { title: 'The chat' });
            update(child, { sessionUpdate: 'session_info_update', title: 'Own  name' });
            update(child, { sessionUpdate: 'session_message_chunk', messageId: 'x', content: text('Who ') });
            update(child, { sessionUpdate: 'session_message_chunk', messageId: 'x', content: text('said this?') });
            about(sessionId, child, { state: { state: '_dreaming' } });
            return done;
        },
        async 'sub-crash'(sessionId) {
            work(sessionId, `${sessionId}-c`);
            say(sessionId, 'Bye.');
            setTimeout(() => process.exit(3), 100);
            return done;
        }
    };
};

/** What the agent sends again when it opens an old chat, and after that what is true now. */
export const replaySubagent = (base, sessionId) => {
    const { update, say } = base;
    const { about, work } = subagentTools(base);
    const [child, old] = [`${sessionId}-c`, `${sessionId}-o`];
    update(sessionId, { sessionUpdate: 'user_message_chunk', content: text('sub') });
    work(sessionId, child);
    about(sessionId, old, { title: 'Old', state: ended('end_turn'), capabilities: { cancel: {} } });
    say(sessionId, 'It works.');
    return () => about(sessionId, child, { capabilities: { cancel: {} }, state: { state: 'running' } });
};
