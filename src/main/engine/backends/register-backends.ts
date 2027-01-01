/**
 * Registers the engines DRAM offers and selects the one the user last chose.
 * Only add an engine here once its adapter works with DRAM's chat protocol.
 */
import { getDramEngine } from '../core.js';
import { backendRegistry, ENGINE_SETTING_KEY } from './backend-registry.js';
import { OpenClawBackend } from './openclaw-backend.js';

const DEFAULT_ENGINE_ID = 'openclaw';

export function registerBackends(stateManager, windowManager, debugLog) {
  backendRegistry.registerEngine(new OpenClawBackend(getDramEngine(windowManager, debugLog), debugLog));

  const saved = stateManager.get(ENGINE_SETTING_KEY);
  const engineId = typeof saved === 'string' && backendRegistry.hasEngine(saved) ? saved : DEFAULT_ENGINE_ID;
  backendRegistry.selectEngine(engineId);
  debugLog(`[Backends] Active engine: ${engineId}`);
}
