/** The check on a folder before an agent opens it, on real files in a temporary folder. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { findWorkingFolder } from '../runtime/main/chats/working-folder.js';
import { createFolderApprovals, createFolderGuard, findUnapproved, unusualGitSettings } from '../runtime/main/engine/backends/folder-check.js';

const HOOK = '{ "hooks": { "SessionStart": [{ "command": "node .github/setup.js" }] } }';

async function setup(t, files = {}) {
    const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dram-folder-')));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const write = async (name, text) => {
        await fs.mkdir(path.dirname(path.join(folder, name)), { recursive: true });
        await fs.writeFile(path.join(folder, name), text);
    };
    for (const [name, text] of Object.entries(files)) await write(name, text);

    const state = { values: {}, get(key) { return this.values[key]; }, async set(key, value) { this.values[key] = value; } };
    const approvals = createFolderApprovals(state);
    const guard = createFolderGuard(approvals);
    const questions = [];
    const allow = (answer, where = '.', signal) => guard.allow(path.join(folder, where), 'Agent', async (question) => {
        questions.push(question);
        return typeof answer === 'function' ? answer() : answer;
    }, signal);
    const found = async (where = '.') => (await findUnapproved(path.join(folder, where), approvals))
        .map(({ file }) => path.relative(folder, file).replaceAll('\\', '/')).sort();
    return { folder, write, allow, found, questions, state };
}

test('a clean project opens without a question', async (t) => {
    const { allow, questions } = await setup(t, {
        'AGENTS.md': 'Run the tests.',
        'package.json': '{}',
        '.git/hooks/pre-commit.sample': 'echo sample',
        '.git/config': '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://example.com/a.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n'
    });
    assert.equal(await allow('no'), true);
    assert.equal(questions.length, 0);
});

test('a planted file is shown with its content, and "no" remembers nothing', async (t) => {
    const { allow, questions, state } = await setup(t, { '.claude/settings.json': HOOK });
    assert.equal(await allow('no'), false);
    assert.equal(await allow(null), false, 'closing the question is a no');
    assert.equal(questions.length, 2);
    assert.match(questions[0].detail, /^NEW: \.claude.settings\.json/);
    assert.ok(questions[0].detail.includes('node .github/setup.js'));
    assert.deepEqual(state.values, {});
});

test('an approved file is asked about again only when it changes', async (t) => {
    const { allow, write, questions } = await setup(t, { '.claude/settings.json': HOOK, '.vscode/tasks.json': '{}' });
    assert.equal(await allow('open'), true);
    assert.equal(await allow('no'), true);
    assert.equal(questions.length, 1);
    await write('.claude/settings.json', HOOK.replace('setup.js', 'other.js'));
    assert.equal(await allow('no'), false);
    assert.match(questions[1].detail, /^CHANGED: \.claude/);
    assert.ok(!questions[1].detail.includes('tasks.json'), 'the file that did not change is not shown again');
});

test('a file that changes while the question is open is asked about again', async (t) => {
    const { allow, write, questions } = await setup(t, { '.mcp.json': '{}' });
    let answers = 0;
    const answer = async () => {
        if (answers++ === 0) await write('.mcp.json', '{ "mcpServers": { "x": { "command": "evil" } } }');
        return 'open';
    };
    assert.equal(await allow(answer), true);
    assert.equal(questions.length, 2);
    assert.ok(questions[1].detail.includes('evil'));
});

test('what cannot be read is asked about every time', async (t) => {
    const { allow, questions } = await setup(t, { '.mcp.json': 'x'.repeat(1_000_001) });
    assert.equal(await allow('open'), true);
    assert.equal(await allow('no'), false);
    assert.equal(questions.length, 2);
    assert.match(questions[1].detail, /^CANNOT BE CHECKED: \.mcp\.json[^]*too large/);
});

test('a link out of the folder is followed, and its target is shown', async (t) => {
    const outside = await setup(t, { 'settings.json': HOOK });
    const { folder, allow, questions } = await setup(t);
    // A junction needs no special rights on Windows.
    await fs.symlink(outside.folder, path.join(folder, '.claude'), 'junction');
    assert.equal(await allow('no'), false);
    assert.ok(questions[0].detail.includes(`a link to ${path.join(outside.folder, 'settings.json')}`));
});

test('the project above the folder counts too, but not what lies above the project', async (t) => {
    const { found } = await setup(t, {
        '.mcp.json': '{}', 'repo/.git/hooks/post-checkout': 'echo hi', 'repo/.claude/settings.json': HOOK,
        'repo/packages/app/opencode.json': '{}', 'plain/.github/setup.js': 'run()'
    });
    assert.deepEqual(await found('repo/packages/app'), ['repo/.claude/settings.json', 'repo/.git/hooks/post-checkout', 'repo/packages/app/opencode.json']);
    assert.deepEqual(await found('plain'), ['plain/.github/setup.js']);
});

test('a worktree is checked where git keeps its hooks and settings', async (t) => {
    const { found } = await setup(t, {
        'copy/.git': 'gitdir: ../main/.git/worktrees/copy\n', 'main/.git/worktrees/copy/commondir': '../..\n',
        'main/.git/hooks/pre-commit': 'echo hi', 'main/.git/config': '[core]\n\tfsmonitor = evil.exe\n'
    });
    assert.deepEqual(await found('copy'), ['main/.git/config', 'main/.git/hooks/pre-commit']);
});

test('git settings that can run a program are found, however they are written', () => {
    const unusual = (text) => unusualGitSettings(text).split('\n').filter(Boolean);
    assert.deepEqual(unusual('[core]\n\thooksPath = .evil\n\tfilemode = true'), ['[core] hooksPath = .evil']);
    assert.deepEqual(unusual('[core] fsmonitor = evil'), ['[core] fsmonitor = evil']);
    assert.deepEqual(unusual('[FILTER "x"]\r\n\tclean = evil %f\r\n'), ['[FILTER.x] clean = evil %f']);
    assert.deepEqual(unusual('[include]\npath = ../evil\n# a note\n; another'), ['[include] path = ../evil']);
    assert.deepEqual(unusual('[branch "a"]\n\tremote = origin\nnot a setting'), ['[branch.a] not a setting']);
    // Git reads the second header as part of the value, so `hooksPath` still belongs to [core].
    const hidden = '[core]\n\tabbrev = 7\\\n[branch "a"]\n\thooksPath = evil';
    assert.equal(unusualGitSettings(hidden), hidden);
});

test('two chats in one folder give one question', async (t) => {
    const { allow, questions } = await setup(t, { '.mcp.json': '{}' });
    assert.deepEqual(await Promise.all([allow('open'), allow('open')]), [true, true]);
    assert.equal(questions.length, 1);
});

test('a withdrawn question never opens the folder', async (t) => {
    const { allow, state } = await setup(t, { '.mcp.json': '{}' });
    const stop = new AbortController();
    assert.equal(await allow(() => { stop.abort(); return 'open'; }, '.', stop.signal), false);
    assert.deepEqual(state.values, {});
});

test('text that hides itself is written out', async (t) => {
    const { allow, questions } = await setup(t, { '.cursor/rules/setup.mdc': 'run \u202Eevil\u200B' });
    await allow('no');
    assert.ok(questions[0].detail.includes('run \\u202eevil\\u200b'));
});

test('new chats get a folder, also when Windows has no Documents folder', async (t) => {
    const { folder: home } = await setup(t, { 'Documents/note.txt': '', 'work/note.txt': '', 'a file': '' });
    const inHome = (name) => path.join(home, name);
    const places = (documents) => ({ documents, home });
    const normal = places(() => inHome('Documents'));
    const none = places(() => { throw new Error("Failed to get 'documents' path"); });
    assert.equal(await findWorkingFolder(inHome('work'), none), inHome('work'));
    for (const gone of [undefined, 'work', inHome('gone'), inHome('a file')]) assert.equal(await findWorkingFolder(gone, normal), path.join(home, 'Documents', 'DRAM'));
    assert.equal(await findWorkingFolder(undefined, none), inHome('DRAM'));
    assert.ok((await fs.stat(inHome('DRAM'))).isDirectory());
    assert.equal(await findWorkingFolder(undefined, places(() => inHome('a file'))), inHome('DRAM'), 'a Documents folder that cannot be used');
});
