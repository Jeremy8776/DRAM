/**
 * DRAM IPC - Storage Handlers
 */
import { app, dialog } from 'electron';
import path from 'path';
import fsPromises from 'fs/promises';
import { hasMark, withoutKeys } from '../../shared/saved-keys.js';
import { validateSettingsKey } from '../ipc-validation.js';

/** What the user said yes to, and what is encrypted. Only the parts that ask the user write these. */
const NOT_FROM_THE_INTERFACE = ['keyGrants', 'toolApprovals', 'folderApprovals', 'addedAgents', 'secrets', 'interface.panels'];

/** The same key, one inside it, or one around it. */
function checkWritable(key: string): void {
    if (NOT_FROM_THE_INTERFACE.some((own) => key === own || key.startsWith(`${own}.`) || own.startsWith(`${key}.`))) throw new Error(`${key} cannot be changed here`);
}

export function registerStorageHandlers(ipc, stateManager, windowManager, debugLog) {
    /**
     * Get a setting value. A key comes out as a mark that says it is saved.
     */
    ipc.handle('storage:get', async (_event, key) => {
        try {
            validateSettingsKey(key);
            return withoutKeys(stateManager.get(key), key);
        } catch (err) {
            debugLog('storage:get error:', err.message);
            // Return undefined instead of null for missing keys
            return undefined;
        }
    });

    /**
     * Set a setting value
     */
    ipc.handle('storage:set', async (_event, key, value) => {
        try {
            validateSettingsKey(key);
            checkWritable(key);
            if (hasMark(value)) throw new Error(`${key} holds the mark of a saved key, and not the key`);
            return await stateManager.set(key, value);
        } catch (err) {
            debugLog('storage:set error:', err.message);
            return false;
        }
    });

    /**
     * Delete a setting
     */
    ipc.handle('storage:delete', async (_event, key) => {
        try {
            validateSettingsKey(key);
            checkWritable(key);
            return await stateManager.delete(key);
        } catch (err) {
            console.error('storage:delete error:', err);
            return false;
        }
    });

    /**
     * Get all settings, with a mark in place of each key
     */
    ipc.handle('storage:getAll', async (_event) => {
        try {
            return withoutKeys(stateManager.getAll());
        } catch (err) {
            console.error('storage:getAll error:', err);
            return {};
        }
    });

    /**
     * Check if encryption is available
     */
    ipc.handle('storage:isEncrypted', async (_event) => {
        return stateManager.secureStorage.isEncryptionAvailable();
    });

    /**
     * DEEP WIPE: Clear all storage, session data, and DRAM configs
     */
    ipc.handle('storage:wipe', async (_event) => {
        try {
            const mainWindow = windowManager.getMainWindow();
            const { response } = await dialog.showMessageBox(mainWindow, {
                type: 'warning',
                title: 'Confirm Full Reset',
                message: 'This will permanently erase local DRAM data on this machine.',
                detail: 'This includes encrypted settings, session storage, and local DRAM config files. This cannot be undone.',
                buttons: ['Cancel', 'Wipe Everything'],
                defaultId: 0,
                cancelId: 0,
                noLink: true
            });
            if (response !== 1) {
                debugLog('Main: Wipe cancelled by user.');
                return false;
            }

            debugLog('Main: Performing COMPLETE SYSTEM WIPE...');

            // 1. Clear SecureStorage files
            await stateManager.secureStorage.wipeAll();

            // 2. Clear Electron session data (cookies, localStorage, indexedDB, cache)
            const win = windowManager.getMainWindow();
            if (win) {
                const session = win.webContents.session;
                await session.clearStorageData();
                await session.clearCache();
            }

            // 3. Clear DRAM Engine config file specifically
            const home = app.getPath('home');
            const configPath = path.join(home, '.dram', 'dram.json');
            try {
                await fsPromises.unlink(configPath);
            } catch {
                // File may not exist, that's fine
            }

            debugLog('Main: Wipe complete.');
            return true;
        } catch (err) {
            console.error('Deep wipe error:', err);
            return false;
        }
    });
}




