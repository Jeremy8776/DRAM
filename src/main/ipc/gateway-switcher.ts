/**
 * DRAM IPC - Gateway Switcher Handlers
 * Lists the registered gateway engines and switches between them.
 */
import { backendRegistry, ENGINE_SETTING_KEY } from '../engine/backends/backend-registry.js';
import type { BackendRegistry, GatewayEngine } from '../engine/backends/backend-registry.js';
import { validateString } from '../ipc-validation.js';

const describe = (engine: GatewayEngine) => ({ id: engine.id, name: engine.name, tier: engine.tier });

/** One engine that fails its check must not hide the others. */
async function checkAvailable(engine: GatewayEngine): Promise<boolean> {
  try {
    return await engine.isAvailable();
  } catch {
    return false;
  }
}

export function registerGatewaySwitcherHandlers(
  ipc,
  stateManager,
  windowManager,
  debugLog,
  registry: BackendRegistry = backendRegistry
) {
  ipc.handle('gateway:getEngines', async () => ({
    success: true,
    engines: await Promise.all(registry.getRegisteredEngines().map(async (engine) => ({
      ...describe(engine),
      isAvailable: await checkAvailable(engine)
    })))
  }));

  ipc.handle('gateway:getCurrentEngine', async () => {
    const engine = registry.getCurrentEngine();
    return { success: true, engineId: engine?.id ?? null, engine: engine ? describe(engine) : null };
  });

  ipc.handle('gateway:switchEngine', async (_event, engineId) => {
    try {
      validateString(engineId, 100);
      await registry.switchEngine(engineId);
      const saved = await stateManager.set(ENGINE_SETTING_KEY, engineId);
      if (!saved) debugLog(`[GatewaySwitcher] Switched to ${engineId}, but the choice was not saved`);
      return { success: true, engineId, saved };
    } catch (err) {
      debugLog(`[GatewaySwitcher] Failed to switch engine: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  registry.on('engineChanged', (engineId) => {
    debugLog(`[GatewaySwitcher] Active engine: ${engineId}`);
    windowManager?.sendToRenderer('gateway:engineChanged', { engineId });
  });

  // The setting can also be changed through storage:set.
  stateManager.on('change', async ({ key, value }) => {
    if (key !== ENGINE_SETTING_KEY || !value || value === registry.getCurrentEngineId()) return;
    try {
      await registry.switchEngine(value);
    } catch (err) {
      debugLog(`[GatewaySwitcher] Could not apply saved engine: ${err.message}`);
    }
  });
}
