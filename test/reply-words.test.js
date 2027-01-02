/** A reply with a code block keeps all its words: on screen, in the saved chat, and for what an agent proposes. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { chatWith } from './helpers/acp-page.mjs';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { extractCanvasPayloadFromMessage } from '../runtime/renderer/modules/chat-canvas.js';
import { splitProposals } from '../runtime/shared/reply-proposals.js';

const SKILL = '---\nname: write-notes\ndescription: Writes notes.\n---\n1. Look at the changes.\n';
const PROPOSAL = `\`\`\`\`skill\n${SKILL}\`\`\`\``;
const CODE = 'Do this:\n\n```js\nlet a;\n```\n\nThen restart it.\n\n```sh\nls\n```\n\nDone.';

test('the words around the code stay, with and without work before them', async (t) => {
    const { chat, shown } = chatWith(t);
    await chat(`say ${CODE}`, 'r1');
    await chat(`work-say ${CODE}`, 'r2');
    assert.deepEqual(shown().map(({ content, streaming }) => [content, streaming]), [[CODE, false], [CODE, false]]);
});

test('a skill that an agent proposes can still be read when the reply is finished', async (t) => {
    const { chat, shown } = chatWith(t);
    await chat(`say Done.\n\n${PROPOSAL}`, 'r1');
    assert.deepEqual(splitProposals(shown()[0].content).skills.map(({ name, text }) => [name, text]), [['write-notes', SKILL]]);
});

test('the canvas gets the longest code of a reply, and never a proposal', () => {
    assert.deepEqual(extractCanvasPayloadFromMessage(CODE), { type: 'code', content: 'let a;', language: 'javascript' });
    assert.equal(extractCanvasPayloadFromMessage(`Done.\n\n${PROPOSAL}`), null);
    assert.equal(extractCanvasPayloadFromMessage(`${CODE}\n\n${PROPOSAL}`).content, 'let a;');
    assert.equal(extractCanvasPayloadFromMessage('Done.'), null);
});

test('a chat that an older DRAM cut gets its words back from the record of the work', async (t) => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-cut-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const files = createChatFiles(folder);
    const cut = (code) => `Code preview (full source is in Canvas):\n\n\`\`\`javascript\n${code}\n\`\`\``;
    const tool = { type: 'tool', id: 'a', name: 'read', status: 'completed', title: 'Read' };
    const reply = (content, ...texts) => ({ role: 'assistant', content, parts: [tool, ...texts.map((text) => ({ type: 'text', text }))] });
    await files.save('main', [
        reply(cut('let a;'), 'I look.', CODE), reply(cut('let b;'), CODE), { role: 'assistant', content: cut('let a;') }, reply('Short.', CODE),
        { ...reply(cut('let a;'), CODE), role: 'user' }
    ]);
    assert.deepEqual((await files.load('main')).map(({ content }) => content), [`I look.\n\n${CODE}`, cut('let b;'), cut('let a;'), 'Short.', cut('let a;')]);
});
