/**
 * The settings of DRAM on disk: plain ones in `settings.json`, and keys, passwords and tokens encrypted in `secure.enc`.
 *
 * Invariants:
 * - A key is never written as plain text. Without encryption it is not saved, and the caller hears that.
 * - Both files are replaced in one step, and one write at a time. So a crash leaves the old file or the new one.
 * - An encrypted file that cannot be read now is put aside before anything is written in its place.
 * - There is one of these in the app. A second one would write back an old copy of everything.
 */

import { app, safeStorage } from 'electron';
import fs from 'fs/promises';
import path from 'path';
import { hasText, holdsKey } from '../shared/saved-keys.js';

/**
 * Whether the system keeps the key of the encryption. On Linux without a keyring, Electron also says that it can
 * encrypt, but with a password that is in its public source. It marks what it made that way with "v10".
 */
async function canKeepKeys(): Promise<boolean> {
  if (!await safeStorage.isAsyncEncryptionAvailable()) return false;
  if (process.platform !== 'linux') return true;
  // When this fails, what is saved already can still be opened, and the next save tells the user.
  const made = await safeStorage.encryptStringAsync('a try').catch(() => null);
  return !made?.subarray(0, 3).equals(Buffer.from('v10'));
}

async function replaceFile(file: string, data: string | Buffer): Promise<void> {
  const draft = `${file}.new`;
  await fs.writeFile(draft, data);
  await fs.rename(draft, file);
}

export class SecureStorage {
  [key: string]: any;

  constructor() {
    this.storageDir = path.join(app.getPath('userData'), 'storage');
    this.settingsFile = path.join(this.storageDir, 'settings.json');
    this.secureFile = path.join(this.storageDir, 'secure.enc');
    this.settings = {};
    this.secureData = {};
    this.initialized = false;
    this.canEncrypt = false;
    this.isUnread = false;
    this.lastWrite = Promise.resolve();
  }

  /**
   * Initialize storage - load existing data
   */
  async initialize() {
    // Ensure storage directory exists
    await fs.mkdir(this.storageDir, { recursive: true });

    // Load plain settings
    try {
      const data = await fs.readFile(this.settingsFile, 'utf-8');
      if (data.trim()) {
        this.settings = JSON.parse(data);
      } else {
        this.settings = {};
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('Error loading settings:', err);
        // Backup corrupted file
        try {
          const backupFile = `${this.settingsFile}.backup.${Date.now()}`;
          await fs.copyFile(this.settingsFile, backupFile);
          console.log('Settings file corrupted, backed up to:', backupFile);
        } catch {
          // Ignore backup errors
        }
      }
      this.settings = {};
    }

    // Load encrypted secure data
    await this.loadSecureData();

    this.initialized = true;
    await this.encryptOldKeys();
  }

  async loadSecureData() {
    this.secureData = {};
    this.canEncrypt = await canKeepKeys().catch(() => false);
    if (!this.canEncrypt) console.warn('Encryption not available - secure storage disabled');

    try {
      const encrypted = await fs.readFile(this.secureFile);
      // Set first, so that a file that fails below is not written over.
      this.isUnread = true;
      if (!this.canEncrypt) return;
      // This also opens the files of older versions, which used the methods without a promise.
      const { result } = await safeStorage.decryptStringAsync(encrypted);
      this.secureData = JSON.parse(result);
      this.isUnread = false;
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Error loading secure data:', err);
    }
  }

  /** Versions before 01/2027 wrote a key as plain text when the computer could not encrypt. */
  async encryptOldKeys() {
    if (!this.canEncrypt) return;
    const found: string[][] = [];
    const look = (value: any, parts: string[]) => {
      if (this.isObject(value)) Object.entries(value).forEach(([name, each]) => look(each, [...parts, name]));
      else if (hasText(value) && holdsKey(parts.join('.'))) found.push(parts);
    };
    look(this.settings, []);
    // A name with a dot in it cannot be reached by a key.
    const keys = found.filter((parts) => parts.every((part) => !part.includes('.'))).map((parts) => parts.join('.'));
    if (keys.length === 0) return;
    const before = structuredClone(this.secureData);
    for (const key of keys) {
      if (this.getNestedValue(this.secureData, key) === undefined) this.setNestedValue(this.secureData, key, this.getNestedValue(this.settings, key));
    }
    if (!await this.saveSecureData()) {
      this.secureData = before;
      return;
    }
    for (const key of keys) this.deleteNestedValue(this.settings, key);
    await this.saveSettings();
  }

  /** One write after the other, each with the data as it is when its turn comes. */
  private write(run: () => Promise<void>, what: string): Promise<boolean> {
    const done = this.lastWrite.then(run).then(() => true, (err) => {
      console.error(`Error saving ${what}:`, err);
      return false;
    });
    this.lastWrite = done;
    return done;
  }

  async saveSecureData() {
    if (!this.canEncrypt) {
      console.warn('Encryption not available - cannot save secure data');
      return false;
    }
    return this.write(async () => {
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(this.secureData));
      if (this.isUnread) await fs.rename(this.secureFile, `${this.secureFile}.unread-${Date.now()}`);
      this.isUnread = false;
      await replaceFile(this.secureFile, encrypted);
    }, 'secure data');
  }

  async saveSettings() {
    return this.write(() => replaceFile(this.settingsFile, JSON.stringify(this.settings, null, 2)), 'settings');
  }

  /**
   * Get a value by key (dot notation supported)
   * Checks secure storage first for known sensitive keys
   */
  async get(key) {
    if (!this.initialized) {
      await this.initialize();
    }

    // Sensitive keys stored in encrypted storage
    if (this.isSensitiveKey(key)) {
      const val = this.getNestedValue(this.secureData, key);
      if (val !== undefined) return val;
      // A number or an empty text is in the plain file when this computer cannot encrypt.
    }

    return this.getNestedValue(this.settings, key);
  }

  /**
   * Set a value by key (dot notation supported)
   * Sensitive keys go to encrypted storage. False when it is not saved.
   */
  async set(key, value) {
    if (!this.initialized) {
      await this.initialize();
    }

    if (this.isSensitiveKey(key)) {
      if (this.canEncrypt) {
        const before = this.getNestedValue(this.secureData, key);
        this.setNestedValue(this.secureData, key, value);
        if (await this.saveSecureData()) return true;
        if (before === undefined) this.deleteNestedValue(this.secureData, key);
        else this.setNestedValue(this.secureData, key, before);
        return false;
      }
      if (hasText(value)) {
        console.warn(`[SecureStorage] This computer cannot encrypt now, so "${key}" is not saved.`);
        return false;
      }
    }

    this.setNestedValue(this.settings, key, value);
    return this.saveSettings();
  }

  /**
   * Delete a value by key
   */
  async delete(key) {
    if (!this.initialized) {
      await this.initialize();
    }

    if (this.isSensitiveKey(key)) {
      const before = this.getNestedValue(this.secureData, key);
      this.deleteNestedValue(this.secureData, key);
      // A file that cannot be read now still has it.
      const isGone = this.canEncrypt ? await this.saveSecureData() : !this.isUnread;
      if (!isGone && before !== undefined) this.setNestedValue(this.secureData, key, before);

      this.deleteNestedValue(this.settings, key);
      return await this.saveSettings() && isGone;
    }

    this.deleteNestedValue(this.settings, key);
    return this.saveSettings();
  }

  /** The keys of the user that tool servers and agents get by name. */
  getSecret(name) {
    const secrets = this.secureData.secrets || {};
    return Object.hasOwn(secrets, name) ? secrets[name] : null;
  }

  async setSecret(name, value) {
    if (!this.isEncryptionAvailable()) return false;
    const before = this.getSecret(name);
    this.setNestedValue(this.secureData, `secrets.${name}`, value);
    const saved = await this.saveSecureData();
    if (!saved && before !== null) this.secureData.secrets[name] = before;
    else if (!saved) this.deleteNestedValue(this.secureData, `secrets.${name}`);
    return saved;
  }

  secretNames() {
    return Object.keys(this.secureData.secrets || {});
  }

  async deleteSecret(name) {
    const value = this.getSecret(name);
    if (value === null) return true;
    delete this.secureData.secrets[name];
    const saved = await this.saveSecureData();
    // It is still in the file, so it must not look deleted.
    if (!saved) this.secureData.secrets[name] = value;
    return saved;
  }

  /**
   * Check if a key should be stored securely
   */
  isSensitiveKey(key) {
    return holdsKey(key);
  }

  /**
   * Get nested value from object using dot notation
   */
  getNestedValue(obj, key) {
    const parts = key.split('.');
    let current = obj;

    for (const part of parts) {
      if (current === undefined || current === null) {
        return undefined;
      }
      current = current[part];
    }

    return current;
  }

  /**
   * Set nested value in object using dot notation
   */
  setNestedValue(obj, key, value) {
    const parts = key.split('.');
    let current = obj;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!(part in current) || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part];
    }

    current[parts[parts.length - 1]] = value;
  }

  /**
   * Delete nested value from object using dot notation
   */
  deleteNestedValue(obj, key) {
    const parts = key.split('.');
    let current = obj;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!(part in current)) {
        return;
      }
      current = current[part];
    }

    delete current[parts[parts.length - 1]];
  }

  /**
   * Check if encryption is available
   */
  isEncryptionAvailable() {
    return this.canEncrypt;
  }

  /**
   * Get all non-sensitive settings (for export/display)
   */
  async getAllSettings() {
    if (!this.initialized) {
      await this.initialize();
    }
    return { ...this.settings };
  }

  /**
   * Get complete snapshot of ALL data (secure + settings)
   * Used for hydrating StateManager
   */
  async getDataSnapshot() {
    if (!this.initialized) {
      await this.initialize();
    }
    // Deep merge settings and secureData
    // Secure data takes precedence if overlaps exist (though they shouldn't)
    const snapshot = this.deepMerge(this.settings, this.secureData);
    // The interface can read the whole state, and it has no use for these.
    delete snapshot.secrets;
    return snapshot;
  }

  deepMerge(target, source) {
    const output = { ...target };
    if (this.isObject(target) && this.isObject(source)) {
      Object.keys(source).forEach(key => {
        if (this.isObject(source[key])) {
          if (!(key in target)) {
            Object.assign(output, { [key]: source[key] });
          } else {
            output[key] = this.deepMerge(target[key], source[key]);
          }
        } else {
          Object.assign(output, { [key]: source[key] });
        }
      });
    }
    return output;
  }

  isObject(item) {
    return (item && typeof item === 'object' && !Array.isArray(item));
  }

  /**
   * Destructive wipe of ALL storage files
   */
  async wipeAll() {
    this.settings = {};
    this.secureData = {};
    this.isUnread = false;
    return this.write(async () => {
      // Also a draft, a file that was put aside, and a copy of a broken one.
      const ours = [this.settingsFile, this.secureFile].map((file) => path.basename(file));
      for (const name of await fs.readdir(this.storageDir)) {
        if (ours.some((each) => name === each || name.startsWith(`${each}.`))) await fs.rm(path.join(this.storageDir, name), { force: true });
      }
    }, 'the wiped storage');
  }
}
