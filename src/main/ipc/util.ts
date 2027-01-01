/**
 * DRAM IPC - Utility Handlers (Orchestrator)
 * 
 * Complies with Golden Rule: Modular structure, files under 500 lines.
 * Delegates to feature-specific modules.
 */
import { backendRegistry } from '../engine/backends/backend-registry.js';
import { getDramEngine } from '../engine/core.js';
import { registerPluginHandlers } from './plugins.js';
import { registerDeviceHandlers } from './devices.js';
import { registerScheduleHandlers } from './schedules.js';
import { registerSystemHandlers } from './system.js';
import { registerChannelHandlers } from './channels.js';
import { registerSkillsHandlers } from './skills.js';
import { registerModelHandlers } from './models.js';
import { registerConfigHandlers } from './config-handler.js';
import { registerTtsHandlers } from './tts.js';
import { registerVoiceHandlers } from './voice.js';
import { registerLocalVoiceHandlers } from './local-voice.js';

// Request deduplication cache
const pendingRequests = new Map();
const REQUEST_TIMEOUT = 30000; // 30 seconds

/**
 * Register all utility IPC handlers
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../secure-storage.js').SecureStorage} secureStorage
 * @param {import('../window-manager.js').WindowManager} windowManager
 * @param {Function} debugLog
 */
export function registerUtilHandlers(ipc, secureStorage, windowManager, debugLog) {
    const dramEngine = getDramEngine(windowManager, debugLog);

    // ... (internalRequest remains the same)
    /**
     * Helper to send an internal request to the engine.
     * Handles deduplication and timeouts.
     * @param {string} method - The RPC method to call.
     * @param {Object} params - The parameters for the call.
     * @param {number} [timeout] - Timeout in milliseconds.
     * @returns {Promise<{ok: boolean, data?: any, error?: any}>}
     */
    async function internalRequest(method, params: any = {}, timeout = REQUEST_TIMEOUT, options: any = {}): Promise<any> {
        const useDedupe = options?.dedupe !== false;
        const requestKey = useDedupe ? `${method}-${JSON.stringify(params)}` : null;

        if (useDedupe && requestKey && pendingRequests.has(requestKey)) {
            return pendingRequests.get(requestKey);
        }

        const requestPromise = new Promise<any>((resolve) => {
            const req = { type: 'req', id: `util-${Date.now()}-${Math.random()}`, method, params };
            const timeoutId = setTimeout(() => {
                if (useDedupe && requestKey) pendingRequests.delete(requestKey);
                resolve({ ok: false, error: { message: `Request timeout after ${timeout}ms` } });
            }, timeout);

            console.log(`[Util] internalRequest: ${method} (${req.id})`);
            // Through the registry, so that a settings page never starts an engine the user did not select.
            backendRegistry.executeRequest(req, (ok, data, error) => {
                clearTimeout(timeoutId);
                if (useDedupe && requestKey) pendingRequests.delete(requestKey);
                resolve({ ok, data, error });
            }).catch(err => {
                clearTimeout(timeoutId);
                if (useDedupe && requestKey) pendingRequests.delete(requestKey);
                resolve({ ok: false, error: { message: err.message } });
            });
        });

        if (useDedupe && requestKey) pendingRequests.set(requestKey, requestPromise);
        return requestPromise;
    }

    // Register feature-specific handlers
    registerConfigHandlers(ipc, windowManager);
    registerModelHandlers(ipc, internalRequest);
    registerPluginHandlers(ipc, internalRequest, secureStorage);
    registerChannelHandlers(ipc, internalRequest);
    registerSkillsHandlers(ipc, internalRequest, secureStorage);
    registerDeviceHandlers(ipc, internalRequest);
    registerScheduleHandlers(ipc, internalRequest, () => backendRegistry.getCurrentEngine()?.name ?? null);
    registerSystemHandlers(ipc, windowManager, internalRequest, dramEngine, debugLog);
    registerTtsHandlers(ipc, internalRequest, secureStorage, registerLocalVoiceHandlers(ipc, windowManager, debugLog));
    registerVoiceHandlers(ipc, secureStorage, windowManager, debugLog, dramEngine);
}






