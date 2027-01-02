/**
 * Runs in Electron (test/saved-keys.test.js): the real encryption of this computer, with a file that an older DRAM wrote.
 * The keys are made up, and everything is in a folder of the test.
 */
import { app, safeStorage } from 'electron';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.argv.at(-1);
const folder = path.join(root, 'user-data', 'storage');
app.setPath('userData', path.join(root, 'user-data'));
const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: 'It took too long' }), 25_000);

/** What Chromium does on Linux without a keyring: the password and everything else is in its source. */
const opensWithPublicPassword = (data) => {
  try {
    const open = createDecipheriv('aes-128-cbc', pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, ' '));
    return Buffer.concat([open.update(data.subarray(3)), open.final()]).toString() === 'a try';
  } catch { return false; }
};

async function start() {
  const { SecureStorage } = await import('../../runtime/main/secure-storage.js');
  const open = async () => { const storage = new SecureStorage(); await storage.initialize(); return storage; };
  if (!await safeStorage.isAsyncEncryptionAvailable()) return end({ isSkipped: true });
  if (opensWithPublicPassword(await safeStorage.encryptStringAsync('a try'))) {
    const storage = await open();
    return end({ isPublic: true, isSaved: await storage.setSecret('NEW', 'made-up-new-key'), files: readdirSync(folder) });
  }
  mkdirSync(folder, { recursive: true });
  // As DRAM did until 01/2027.
  writeFileSync(path.join(folder, 'secure.enc'), safeStorage.encryptString(JSON.stringify({ secrets: { OLD: 'made-up-old-key' } })));
  const storage = await open();
  const old = storage.getSecret('OLD');
  const isSaved = await storage.setSecret('NEW', 'made-up-new-key');
  const again = await open();
  end({
    old, isSaved, names: again.secretNames(), next: again.getSecret('NEW'), files: readdirSync(folder),
    isPlain: readdirSync(folder).some((name) => readFileSync(path.join(folder, name)).includes('made-up'))
  });
}
app.whenReady().then(start).catch((err) => end({ error: err.stack }));
