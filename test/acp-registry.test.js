/** The public agent registry: format checks, offline use and installed agents. No network, and nothing is started. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { findInstalled, namesOf } from '../runtime/main/engine/backends/acp-installed.js';
import { listAgentOffers, REGISTRY_URL } from '../runtime/main/engine/backends/acp-registry.js';
import { parseRegistry, registryPlatform } from '../runtime/main/engine/backends/acp-registry-format.js';

const IS_WINDOWS = process.platform === 'win32';
const HERE = registryPlatform();
const SHA = 'ab'.repeat(32);

const entry = (overrides = {}) => ({
    id: 'sample', name: 'Sample', version: '1.2.3', description: 'A sample agent', authors: ['Someone'], license: 'MIT',
    license_url: 'https://example.com/license', distribution: { npx: { package: '@scope/sample@1.2.3', args: ['--acp'] } },
    ...overrides
});
const registry = (...agents) => JSON.stringify({ version: '1.0.0', agents, extensions: [] });
const parseOne = (overrides, platform) => parseRegistry(registry(entry({ id: 'other' }), entry(overrides)), platform);
/** Why an entry was refused. The entry beside it must survive. */
function refusal(overrides) {
    const { agents, skipped } = parseOne(overrides);
    assert.ok(agents.some(({ id }) => id === 'other'));
    assert.equal(skipped.length, 1, JSON.stringify(overrides));
    return skipped[0].reason;
}
const npx = (value) => ({ distribution: { npx: { package: 'sample', ...value } } });
const binary = (value) => ({ distribution: { binary: { [HERE]: { archive: 'https://example.com/a.zip', cmd: './sample', ...value } } } });

async function tempFolder(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram registry '));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

test('reads the three ways to get an agent, and picks the download for this computer', () => {
    const target = (name) => ({ archive: `https://example.com/${name}.zip`, cmd: './dist\\sample.exe', args: ['acp'], env: { SAMPLE: '1' }, sha256: SHA.toUpperCase() });
    const distribution = {
        binary: { 'windows-x86_64': target('win'), 'linux-x86_64': target('linux') },
        npx: { package: '@scope/sample@1.2.3' },
        uvx: { package: 'sample==1.2.3', args: ['-x'] }
    };
    const { agents, skipped } = parseOne({ distribution }, 'windows-x86_64');
    assert.deepEqual(skipped, []);
    assert.deepEqual(agents[1], {
        id: 'sample', name: 'Sample', version: '1.2.3', description: 'A sample agent', authors: ['Someone'], license: 'MIT',
        licenseUrl: 'https://example.com/license', website: null, repository: null, icon: null,
        sources: [
            { kind: 'binary', archive: 'https://example.com/win.zip', sha256: SHA, cmd: './dist\\sample.exe', args: ['acp'], env: { SAMPLE: '1' } },
            { kind: 'npx', package: '@scope/sample@1.2.3', args: [], env: {} },
            { kind: 'uvx', package: 'sample==1.2.3', args: ['-x'], env: {} }
        ]
    });
});

test('names computers the way the registry does', () => {
    assert.equal(registryPlatform('win32', 'x64'), 'windows-x86_64');
    assert.equal(registryPlatform('darwin', 'arm64'), 'darwin-aarch64');
    assert.equal(registryPlatform('linux', 'x64'), 'linux-x86_64');
});

test('an agent without anything for this computer stays listed, with no way to get it', () => {
    const { agents, skipped } = parseOne({ distribution: { binary: { 'plan9-mips': { archive: 'https://example.com/a', cmd: 'a' } } } });
    assert.deepEqual([agents[1].sources, skipped], [[], []]);
});

test('unknown fields and unknown ways to install are ignored when a known one works', () => {
    const { agents, skipped } = parseOne({ future: { a: 1 }, distribution: { npx: { package: 'sample', future: true }, docker: { image: 'x' } } });
    assert.deepEqual([agents[1].sources.length, 'future' in agents[1], skipped], [1, false, []]);
    assert.match(refusal({ distribution: { docker: { image: 'x' } } }), /does not know/);
});

test('one unusable source does not hide a good one', () => {
    const { agents, skipped } = parseOne({ distribution: { ...binary({ cmd: '../evil' }).distribution, npx: { package: 'sample' } } });
    assert.deepEqual([agents[1].sources.map(({ kind }) => kind), skipped], [['npx'], []]);
});

test('entries that are not agents are skipped with a reason, and the rest survive', () => {
    const { agents, skipped } = parseRegistry(registry(null, 'text', [], {}, entry(), entry({ name: 'Copy' }), entry({ id: '../up' })));
    assert.deepEqual(agents.map(({ id, name }) => [id, name]), [['sample', 'Sample']]);
    assert.deepEqual(skipped.map((each) => each.entry), ['entry 1', 'entry 2', 'entry 3', 'entry 4', 'sample', 'entry 7']);
    assert.match(refusal({ version: 'latest' }), /release number/);
    assert.match(refusal({ name: 7 }), /no name/);
    assert.match(refusal({ distribution: null }), /how to get it/);
});

test('only a plain package name passes, because npx and uvx also take folders, addresses and options', () => {
    for (const bad of ['', '-c', '--call=calc', '../folder', '/abs', 'C:\\x', 'git+https://x.y/z', 'github:a/b', 'a/b', 'https://x.y/z.tgz', 'a b', 'a@file:../x', 'a&calc', 'a\n', 7]) {
        assert.match(refusal(npx({ package: bad })), /plain package name/, String(bad));
        assert.match(refusal({ distribution: { uvx: { package: bad } } }), /plain package name/, String(bad));
    }
});

test('a download must be https, with a program inside it and a real checksum', () => {
    for (const archive of ['http://example.com/a.zip', 'file:///a.zip', 'https://user:pass@example.com/a.zip', 'nonsense', undefined]) {
        assert.match(refusal(binary({ archive })), /https address/, String(archive));
    }
    for (const cmd of ['../evil.exe', './a/../../evil', '/bin/sh', '\\\\server\\x', 'C:\\Windows\\x.exe', 'C:x.exe', 'folder/', '.', 'a b;c', 7, undefined]) {
        assert.match(refusal(binary({ cmd })), /inside the download/, String(cmd));
    }
    assert.match(refusal(binary({ sha256: 'abc' })), /SHA-256/);
});

test('arguments and variables must be plain, and may not change which code runs', () => {
    for (const args of ['--acp', [1], ['a\nb'], ['a\0'], Array(51).fill('a')]) assert.match(refusal(npx({ args })), /arguments/);
    for (const env of [[], { 'A B': '1' }, { A: 1 }, { A: 'x\ny' }]) assert.match(refusal(npx({ env })), /environment variable/);
    for (const name of ['PATH', 'Path', 'NODE_OPTIONS', 'npm_config_registry', 'UV_INDEX_URL', 'PYTHONPATH', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES']) {
        assert.match(refusal(npx({ env: { [name]: 'x' } })), /can change what runs/, name);
    }
});

test('shown text loses hidden characters and bad links', () => {
    const { agents: [, agent] } = parseOne({
        name: ' Sam\u202Eple\u0000 ', description: 'x'.repeat(900), website: 'javascript:alert(1)', icon: 'http://x.y/i.svg', authors: 'Someone', license: undefined
    });
    assert.deepEqual([agent.name, agent.description.length, agent.website, agent.icon, agent.authors, agent.license], ['Sam ple', 500, null, null, [], '']);
});

test('a file that is not a registry is refused as a whole', () => {
    assert.throws(() => parseRegistry('<html>'), /not valid JSON/);
    for (const text of ['null', '[]', '{"version":"1.0.0"}']) assert.throws(() => parseRegistry(text), /no list of agents/);
    assert.throws(() => parseRegistry(JSON.stringify({ version: '2.0.0', agents: [entry()] })), /newer format/);
    assert.throws(() => parseRegistry(registry({})), /no agent that DRAM can read/);
});

/** A PATH folder holding an npm package and its command, laid out as npm does on this system. */
async function installNpm(root, name, bin, commands) {
    const folder = path.join(root, 'bin');
    const modules = IS_WINDOWS ? path.join(folder, 'node_modules') : path.join(root, 'lib', 'node_modules');
    await fs.mkdir(path.join(modules, name), { recursive: true });
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(modules, name, 'package.json'), JSON.stringify({ name, bin }));
    for (const command of commands) await addProgram(folder, command);
    return folder;
}
async function addProgram(folder, name) {
    const file = path.join(folder, IS_WINDOWS ? `${name}.cmd` : name);
    await fs.writeFile(file, '', { mode: 0o755 });
    return file;
}
const agentWith = (distribution) => parseOne({ distribution }).agents[1];

test('an npm agent is installed when its package is, whatever its command is called', async (t) => {
    const root = await tempFolder(t);
    const agent = agentWith({ npx: { package: '@scope/sample@1.2.3', args: ['--acp'], env: { A: '1' } } });
    const empty = path.join(root, 'empty');
    await fs.mkdir(empty);
    await addProgram(empty, 'sample');
    assert.equal(await findInstalled(agent, { PATH: empty }), null, 'a program that only shares the name is not the package');

    const folder = await installNpm(root, '@scope/sample', { smp: 'cli.js' }, ['smp']);
    const program = path.join(folder, IS_WINDOWS ? 'smp.cmd' : 'smp');
    const env = { PATH: [empty, folder].join(path.delimiter) };
    assert.deepEqual(await findInstalled(agent, env), { program, args: ['--acp'], env: { A: '1' }, match: 'package' });
});

test('a package from pnpm is found too, in the folders that pnpm 10 makes', async (t) => {
    const home = await tempFolder(t);
    const modules = path.join(home, 'global', '5', 'node_modules', '@scope', 'sample');
    await fs.mkdir(modules, { recursive: true });
    await fs.writeFile(path.join(modules, 'package.json'), JSON.stringify({ name: '@scope/sample', bin: { smp: 'cli.js' } }));
    const agent = agentWith({ npx: { package: '@scope/sample' } });
    assert.equal(await findInstalled(agent, { PATH: home }), null, 'a package without its command cannot be started');
    const program = await addProgram(home, 'smp');
    assert.deepEqual(await findInstalled(agent, { PATH: home }), { program, args: [], env: {}, match: 'package' });
});

/** Installs the package, then its command, and looks for it after each. */
async function findIn(modules, commands) {
    await fs.mkdir(path.join(modules, '@scope', 'sample'), { recursive: true });
    await fs.mkdir(commands, { recursive: true });
    await fs.writeFile(path.join(modules, '@scope', 'sample', 'package.json'), JSON.stringify({ name: '@scope/sample', bin: { smp: 'cli.js' } }));
    const agent = agentWith({ npx: { package: '@scope/sample' } });
    const before = await findInstalled(agent, { PATH: commands });
    const program = await addProgram(commands, 'smp');
    return { before, isFound: (await findInstalled(agent, { PATH: commands }))?.program === program };
}

test('a package from pnpm 11 or bun is found in the folders that their docs name', async (t) => {
    const home = await tempFolder(t);
    await fs.mkdir(path.join(home, 'pnpm', 'global', 'v11', 'other-group'), { recursive: true });
    const found = { before: null, isFound: true };
    assert.deepEqual(await findIn(path.join(home, 'pnpm', 'global', 'v11', 'a1b2', 'node_modules'), path.join(home, 'pnpm', 'bin')), found);
    assert.deepEqual(await findIn(path.join(home, '.bun', 'install', 'global', 'node_modules'), path.join(home, '.bun', 'bin')), found);
    assert.deepEqual(await findIn(path.join(home, 'x', 'global', 'v11', 'a1b2', 'node_modules'), path.join(home, 'x', 'tools')), { before: null, isFound: false }, 'only beside a folder called bin');
});

test('a download whose name has the platform is found by its short name', async (t) => {
    assert.deepEqual(namesOf('./duo-windows-x64-baseline.exe', 'gitlab-duo'), ['duo-windows-x64-baseline', 'duo']);
    assert.deepEqual(namesOf('./pool-darwin-arm64', 'poolside'), ['pool-darwin-arm64', 'pool']);
    assert.deepEqual(namesOf('.\\sigit-win-amd64.exe', 'sigit'), ['sigit-win-amd64', 'sigit']);
    assert.deepEqual(namesOf('./cli_windows_x64.exe', 'antigravity-acp'), ['cli_windows_x64'], 'a word that fits any product');
    assert.deepEqual(namesOf('dist/vibe-acp', 'mistral-vibe'), ['vibe-acp']);

    const folder = await tempFolder(t);
    const agent = agentWith({ binary: { [HERE]: { archive: 'https://example.com/a.zip', cmd: './sample-linux-x64', args: [] } } });
    const short = await addProgram(folder, 'sample');
    assert.deepEqual([(await findInstalled(agent, { PATH: folder })).program, (await findInstalled(agent, { PATH: folder })).match], [short, 'name']);
    const whole = await addProgram(folder, 'sample-linux-x64');
    assert.equal((await findInstalled(agent, { PATH: folder })).program, whole, 'the exact name comes first');
});

test('the command of a package is chosen as npx chooses it', async (t) => {
    const cases = [
        ['cli.js', 'sample'],
        [{ one: 'cli.js', two: 'cli.js' }, 'one'],
        [{ helper: 'h.js', sample: 'cli.js' }, 'sample'],
        [{ helper: 'h.js', tool: 't.js' }, null],
        [{ '../../evil': 'cli.js' }, null],
        [undefined, null]
    ];
    for (const [bin, expected] of cases) {
        const folder = await installNpm(await tempFolder(t), 'sample', bin, ['sample', 'one', 'two', 'helper', 'tool']);
        const found = await findInstalled(agentWith({ npx: { package: 'sample' } }), { PATH: folder });
        assert.equal(found && path.parse(found.program).name, expected, JSON.stringify(bin));
    }
});

test('other agents are found by the name of their program, marked as less certain', async (t) => {
    const folder = await tempFolder(t);
    const program = await addProgram(folder, 'sample');
    const env = { PATH: folder };
    const download = { archive: 'https://example.com/a.zip', cmd: './dist/sample.exe', args: ['acp'] };
    assert.deepEqual(await findInstalled(agentWith({ binary: { [HERE]: download } }), env), { program, args: ['acp'], env: {}, match: 'name' });
    assert.deepEqual(await findInstalled(agentWith({ uvx: { package: 'sample==1.2.3' } }), env), { program, args: [], env: {}, match: 'name' });
    assert.equal(await findInstalled(agentWith({ uvx: { package: 'absent' } }), env), null);

    const withPackage = await installNpm(await tempFolder(t), 'sample', 'cli.js', ['sample']);
    const both = agentWith({ binary: { [HERE]: download }, npx: { package: 'sample' } });
    assert.equal((await findInstalled(both, { PATH: [folder, withPackage].join(path.delimiter) })).match, 'package');
});

/** Loads the list with a fake download, which is either a body, a response or an error. */
async function loader(t) {
    const folder = await tempFolder(t);
    const cacheFile = path.join(folder, 'state', 'registry.json');
    const logs = [];
    const load = (answer) => listAgentOffers({
        cacheFile, env: { PATH: '' }, debugLog: (line) => logs.push(line),
        fetch: async (url, options) => {
            assert.equal(url, REGISTRY_URL);
            assert.equal(options.redirect, 'error');
            if (answer instanceof Error) throw answer;
            return answer instanceof Response ? answer : new Response(answer);
        }
    });
    return { load, logs, cacheFile };
}
const offline = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });

test('a live list is saved and then used offline, with the reason it is not live', async (t) => {
    const { load, logs, cacheFile } = await loader(t);
    const live = await load(registry(entry(), entry({ id: 'bad', version: 'x' })));
    assert.deepEqual([live.source, live.error, live.agents.map(({ id, installed }) => [id, installed])], ['live', null, [['sample', null]]]);
    assert.deepEqual(live.skipped.map((each) => each.entry), ['bad']);
    assert.ok(logs.some((line) => line.includes('Skipped bad')));
    assert.deepEqual(await fs.readdir(path.dirname(cacheFile)), ['registry.json']);

    const saved = await load(offline());
    assert.deepEqual([saved.source, saved.agents], ['saved', live.agents]);
    assert.match(saved.error, /ENOTFOUND/);
    assert.ok(Math.abs(Date.parse(saved.updatedAt) - Date.now()) < 60_000);
});

test('a bad answer never replaces the saved list', async (t) => {
    const { load, cacheFile } = await loader(t);
    await load(registry(entry()));
    const before = await fs.readFile(cacheFile, 'utf8');
    const answers = [
        ['<html>login</html>', /not valid JSON/],
        [registry(), /no agent/],
        [new Response(registry(entry({ id: 'error-page' })), { status: 503 }), /503/],
        ['x'.repeat(5 * 1024 * 1024 + 1), /too large/]
    ];
    for (const [answer, reason] of answers) {
        const offers = await load(answer);
        assert.deepEqual([offers.source, offers.agents.map(({ id }) => id)], ['saved', ['sample']]);
        assert.match(offers.error, reason);
    }
    assert.equal(await fs.readFile(cacheFile, 'utf8'), before);
});

test('offline without a usable saved list gives an empty list and a reason', async (t) => {
    const { load, cacheFile } = await loader(t);
    const nothing = { agents: [], skipped: [], source: 'none', updatedAt: null };
    const { error, ...rest } = await load(offline());
    assert.deepEqual(rest, nothing);
    assert.match(error, /could not be reached/);
    await fs.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.writeFile(cacheFile, '{"version":"1.0.0","agents":[{"id":"sam');
    assert.equal((await load(offline())).source, 'none');
});

test('a list that cannot be saved is still returned', async (t) => {
    const { load, logs, cacheFile } = await loader(t);
    await fs.writeFile(path.dirname(cacheFile), 'a file where the folder should be');
    assert.equal((await load(registry(entry()))).source, 'live');
    assert.ok(logs.some((line) => line.includes('Could not save')));
});
