/** What the engine says only in its log: a failure finds its chat, and the user hears what they can mend. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createLogReader } from '../resources/main/engine/engine-words.js';

function reader(model = 'ollama/qwen3:14b') {
    const failures = [];
    const problems = [];
    const read = createLogReader({ getModel: () => model, onFailure: (failure) => failures.push(failure), onProblem: ({ id }) => problems.push(id) });
    return { read, failures, problems };
}

test('a failure names the chat that the line before it named, colours or not', () => {
    const { read, failures } = reader();
    read('[diagnostic] lane task error: lane=session:agent:main:chat-1 durationMs=81 error="Error: no"');
    read('\u001b[31mEmbedded agent failed before reply: Unknown model: x/y. \u001b[0m');
    assert.deepEqual(failures, [{ sessionKey: 'agent:main:chat-1', errorMessage: 'Unknown model: x/y.' }]);
});

test('both lines can come at once, and a chat is not used for the next failure', () => {
    const { read, failures } = reader();
    read('lane task error: lane=main\r\nlane task error: lane=session:agent:main:chat-2 x\r\nEmbedded agent failed before reply: one');
    read('Embedded agent failed before reply: two');
    assert.deepEqual(failures, [{ sessionKey: 'agent:main:chat-2', errorMessage: 'one' }, { errorMessage: 'two' }]);
});

test('a problem is told once, and one of the local models only when they are in use', () => {
    const local = reader();
    for (let i = 0; i < 10; i++) local.read('WhatsApp session logged out.\nFailed to discover Ollama models: fetch failed');
    assert.deepEqual(local.problems, ['whatsapp-signed-out', 'local-models-off']);
    const cloud = reader('anthropic/some-model');
    cloud.read('Failed to discover Ollama models: fetch failed');
    assert.deepEqual(cloud.problems, []);
});
