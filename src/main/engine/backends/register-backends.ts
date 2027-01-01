/**
 * Registers the engines DRAM offers and selects the one the user last chose.
 * Only add an engine here once its adapter works with DRAM's chat protocol.
 */
import { app } from 'electron';
import fs from 'fs/promises';
import path from 'path';
import { setupConfigSync } from '../../state/config-sync.js';
import { requestUiPrompt } from '../../ui-prompt.js';
import { getDramEngine, killGatewayProcessesOnPort } from '../core.js';
import { ACP_AGENTS } from './acp-agents.js';
import { AcpBackend } from './acp-backend.js';
import { backendRegistry, ENGINE_SETTING_KEY } from './backend-registry.js';
import { createChatFiles } from './chat-files.js';
import { HttpRestBackend } from './http-rest-backend.js';
import { readModelServers } from './model-servers.js';
import { OpenClawBackend } from './openclaw-backend.js';
import { createSavedSessions } from './saved-sessions.js';

const DEFAULT_ENGINE_ID = 'openclaw';

/** The workspace from Settings, or the folder the setup wizard suggests. */
async function getWorkingFolder(stateManager): Promise<string> {
  const chosen = stateManager.get('settings.workspacePath');
  if (typeof chosen === 'string' && path.isAbsolute(chosen)) {
    const stat = await fs.stat(chosen).catch(() => null);
    if (stat?.isDirectory()) return chosen;
  }
  const fallback = path.join(app.getPath('documents'), 'DRAM');
  await fs.mkdir(fallback, { recursive: true });
  return fallback;
}

export function registerBackends(stateManager, windowManager, debugLog) {
  backendRegistry.registerEngine(new OpenClawBackend(
    getDramEngine(windowManager, debugLog),
    debugLog,
    { onFirstStart: (modules) => setupConfigSync(stateManager, modules), killOnPort: killGatewayProcessesOnPort }
  ));

  // Copied before config sync adds the API keys saved in DRAM, so an agent gets only what the
  // user's own environment holds.
  const env = { ...process.env };
  for (const agent of ACP_AGENTS) {
    backendRegistry.registerEngine(new AcpBackend(agent, {
      send: (channel, data) => windowManager.sendToRenderer(channel, data),
      askUser: async (question, signal) => {
        const answer = await requestUiPrompt(windowManager, { ...question, kind: 'choice' }, signal);
        return typeof answer.value === 'string' && !answer.cancelled ? answer.value : null;
      },
      getWorkingFolder: () => getWorkingFolder(stateManager),
      savedSessions: createSavedSessions(stateManager, agent.id),
      env,
      version: app.getVersion(),
      debugLog
    }));
  }

  for (const server of readModelServers(stateManager.get('modelServers'))) {
    backendRegistry.registerEngine(new HttpRestBackend(server, {
      send: (channel, data) => windowManager.sendToRenderer(channel, data),
      chats: createChatFiles(path.join(app.getPath('userData'), 'chats', server.id)),
      debugLog
    }));
  }

  const saved = stateManager.get(ENGINE_SETTING_KEY);
  const engineId = typeof saved === 'string' && backendRegistry.hasEngine(saved) ? saved : DEFAULT_ENGINE_ID;
  backendRegistry.selectEngine(engineId);
  debugLog(`[Backends] Active engine: ${engineId}`);
}
