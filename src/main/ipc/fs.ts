/**
 * DRAM IPC - File System Handlers
 */
import { app, shell } from 'electron';
import fsPromises from 'fs/promises';
import path from 'path';
import { validateString } from '../ipc-validation.js';
import { validateSafePath } from './shell-fs-utils.js';

export function registerFsHandlers(ipc, secureStorage, _windowManager, _debugLog) {
    async function getAllowedPaths() {
        const home = app.getPath('home');
        const workspacePath = await secureStorage.get('settings.workspacePath');
        const canvasWorkspacePath = await secureStorage.get('settings.canvasWorkspacePath');
        const allowedPaths = [path.join(home, '.dram')];
        for (const candidate of [workspacePath, canvasWorkspacePath]) {
            if (typeof candidate === 'string' && candidate.trim().length > 0) {
                allowedPaths.push(candidate);
            }
        }
        return allowedPaths;
    }

    /**
     * Read file content
     */
    ipc.handle('fs:read', async (event, filePath) => {
        try {
            validateString(filePath, 1000);
            const allowedPaths = await getAllowedPaths();

            const safePath = validateSafePath(filePath, allowedPaths);
            try {
                await fsPromises.access(safePath);
                return await fsPromises.readFile(safePath, 'utf-8');
            } catch (fsErr) {
                if (fsErr?.code === 'ENOENT') {
                    return null;
                }
                console.warn(`fs:read failed for ${filePath}:`, fsErr.message);
                throw new Error(`Failed to read file: ${fsErr.message}`);
            }
        } catch (err) {
            console.error('fs:read error:', err);
            throw err;
        }
    });

    /**
     * Write file content
     */
    ipc.handle('fs:write', async (event, filePath, content) => {
        try {
            validateString(filePath, 1000);
            const allowedPaths = await getAllowedPaths();

            const safePath = validateSafePath(filePath, allowedPaths);
            await fsPromises.mkdir(path.dirname(safePath), { recursive: true });
            await fsPromises.writeFile(safePath, content, 'utf-8');
            return true;
        } catch (err) {
            console.error('fs:write error:', err);
            throw err;
        }
    });

    /** Shows the user's folder for new chats in the computer's own file window. The interface does not name it. */
    ipc.handle('fs:openWorkspace', async () => {
        const folder = await secureStorage.get('settings.workspacePath');
        if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder first.');
        if (!(await fsPromises.stat(folder).catch(() => null))?.isDirectory()) throw new Error(`The folder ${folder} is not there.`);
        const problem = await shell.openPath(folder);
        if (problem) throw new Error(problem);
    });

    /**
     * List directory contents
     */
    ipc.handle('fs:list', async (event, dirPath) => {
        try {
            validateString(dirPath, 1000);
            const allowedPaths = await getAllowedPaths();

            const safePath = validateSafePath(dirPath, allowedPaths);
            let entries = [];
            try {
                entries = await fsPromises.readdir(safePath, { withFileTypes: true });
            } catch (fsErr) {
                if (fsErr?.code === 'ENOENT') {
                    // Missing directory is treated as empty for first-run UX.
                    // Create it so subsequent reads/writes do not keep failing.
                    try {
                        await fsPromises.mkdir(safePath, { recursive: true });
                    } catch {
                        // Fall through and still return empty.
                    }
                    return [];
                }
                throw fsErr;
            }

            return entries.map(entry => ({
                name: entry.name,
                isDir: entry.isDirectory(),
                ext: path.extname(entry.name).toLowerCase()
            }));
        } catch (err) {
            console.error('fs:list error:', err);
            throw err;
        }
    });
}




