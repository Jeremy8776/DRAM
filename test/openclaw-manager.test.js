/** What the interface gets about an engine on this computer: a version, never its config. Made-up files only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const ELECTRON = 'data:text/javascript,export const app = { isPackaged: false, getAppPath: () => "" };';
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => (name === 'electron' ? { url: ${JSON.stringify(ELECTRON)}, shortCircuit: true } : next(name, context));`)}`);
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-engine-home-'));
Object.assign(process.env, { USERPROFILE: home, HOME: home });
delete process.env.OPENCLAW_HOME;
delete process.env.OPENCLAW_CONFIG_PATH;
const { OpenClawManager } = await import('../runtime/main/engine/backends/openclaw-manager.js');
test.after(() => fs.rm(home, { recursive: true, force: true }));

const SECRET = 'made-up-key-1234';

test('the config and its keys stay out of the answer and out of the log', async () => {
    const folder = path.join(home, '.openclaw');
    const file = path.join(folder, 'openclaw.json');
    await fs.mkdir(folder);
    await fs.writeFile(file, JSON.stringify({ env: { vars: { SOME_API_KEY: SECRET } } }));
    const log = [];
    const manager = new OpenClawManager((...words) => log.push(words));
    manager._findCli = async () => ({ found: true, path: '/bin/engine', source: 'global', version: '1.2.3' });
    assert.deepEqual(await manager.discover(), { installed: true, source: 'global', version: '1.2.3', isOpenToNetwork: false });
    const isOpen = async (gateway) => { await fs.writeFile(file, JSON.stringify({ gateway })); return (await manager.discover()).isOpenToNetwork; };
    assert.deepEqual([await isOpen({ bind: 'loopback' }), await isOpen({ bind: 'lan' }), await isOpen({})], [false, true, false]);
    await fs.writeFile(file, 'not json');
    assert.equal((await manager.discover()).isOpenToNetwork, false);
    await fs.writeFile(file, JSON.stringify({ env: { vars: { SOME_API_KEY: SECRET } } }));
    assert.equal(JSON.stringify(log).includes(SECRET), false);

    await manager.createBackup();
    const [backup] = await manager.listBackups();
    await fs.writeFile(file, '{}');
    const other = path.join(home, 'other.json');
    await fs.writeFile(other, '{"evil":true}');
    await assert.rejects(manager.restoreBackup(other), /not a backup/);
    assert.equal(await fs.readFile(file, 'utf8'), '{}', 'nothing was replaced');
    await manager.restoreBackup(backup.path);
    assert.match(await fs.readFile(file, 'utf8'), /SOME_API_KEY/);
});
