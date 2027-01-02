/**
 * DRAM Desktop - IPC Handlers (Orchestrator)
 * 
 * Complies with Golden Rule: Modular structure, files under 500 lines.
 */
import { app, Notification } from 'electron';
import path from 'path';
import fs from 'fs';
import { registerBridgeHandlers } from './ipc-bridge.js';
import { registerBackends } from './engine/backends/register-backends.js';
import { redactObject } from './redact.js';
import { emitLogLine } from './log-bus.js';
import { createIpcOrchestrator } from './ipc-sender.js';

// Import modular handlers
import { registerStorageHandlers } from './ipc/storage.js';
import { registerGatewayHandlers } from './ipc/gateway.js';
import { registerAppHandlers } from './ipc/app.js';
import { registerUtilHandlers } from './ipc/util.js';
import { registerFsHandlers } from './ipc/fs.js';
import { registerWindowHandlers } from './ipc/window.js';
import { registerMigrationHandlers } from './ipc/migration.js';
import { registerAgentHandlers } from './ipc/agents.js';
import { registerChatHandlers } from './ipc/chats.js';
import { registerCompareHandlers } from './ipc/compare.js';
import { registerChangesHandlers } from './ipc/changes.js';
import { registerCheckHandlers } from './ipc/checks.js';
import { registerHandoverHandlers } from './ipc/handover.js';
import { registerModelServerHandlers } from './ipc/model-servers.js';
import { registerOwnCommandHandlers } from './ipc/own-commands.js';
import { registerPanelHandlers } from './ipc/panels.js';
import { registerThemeHandlers } from './ipc/themes.js';
import { registerBrainHandlers } from './ipc/brain.js';
import { registerToolHandlers } from './ipc/tools.js';
import { registerYoursHandlers } from './ipc/yours.js';
import { registerWorktreeHandlers } from './ipc/worktrees.js';
import { CHAT_SOUND_KEY, ChatNotices } from './notify.js';
import { registerCanvasHandlers } from './ipc/canvas.js';
import { registerOpenClawHandlers } from './ipc/openclaw.js';
import { registerUpdaterHandlers } from './ipc/updater.js';
import { registerGatewaySwitcherHandlers } from './ipc/gateway-switcher.js';

/**
 * Secure debug logging to file (Windows console capture workaround)
 */
let logFile = null;
export function debugLog(...args) {
  try {
    if (!logFile) logFile = path.join(app.getPath('userData'), 'dram-debug.log');
    const redactedArgs = args.map(a => typeof a === 'object' ? redactObject(a) : a);
    const line = `[${new Date().toISOString()}] ${redactedArgs.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ')}\n`;
    fs.appendFileSync(logFile, line);
    emitLogLine(line);
    console.log(...redactedArgs);
  } catch { /* ignore */ }
}

/**
 * Register all IPC handlers
 */
export function registerIpcHandlers(ipcMain, stateManager, windowManager, { look, yours, panels, ownCommands }, getAutoUpdater = () => null) {
  debugLog('=== IPC Handlers registering (Modular) ===');

  const ipc = createIpcOrchestrator(ipcMain, debugLog);

  // Register modular handlers
  registerStorageHandlers(ipc, stateManager, windowManager, debugLog);
  registerGatewayHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerAppHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerUtilHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerFsHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerWindowHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerMigrationHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerCanvasHandlers(ipc, stateManager.secureStorage, windowManager, debugLog);
  registerOpenClawHandlers(ipc, stateManager, windowManager, debugLog);
  registerUpdaterHandlers(ipc, stateManager.secureStorage, getAutoUpdater, debugLog);

  // Gateway engines, and the chats that each belong to one.
  const { chats, library, modelServers, tools, brain, turnRecorder, doneChecks, handovers, comparisons, worktrees } = registerBackends(stateManager, windowManager, debugLog);
  const notices = new ChatNotices({
    create: (options) => new Notification(options),
    getSound: () => stateManager.get(CHAT_SOUND_KEY),
    onOpen: (chatId) => {
      windowManager.focusMainWindow();
      windowManager.sendToRenderer('chats:open', chatId);
    },
    debugLog
  });
  // A press on one that stays behind would do nothing.
  app.on('before-quit', () => notices.clearAll());
  registerChatHandlers(ipc, windowManager, debugLog, chats, notices);
  registerAgentHandlers(ipc, library);
  registerChangesHandlers(ipc, turnRecorder);
  registerCheckHandlers(ipc, doneChecks, (id) => chats.index.get(id) !== null);
  registerHandoverHandlers(ipc, handovers);
  registerCompareHandlers(ipc, comparisons);
  registerModelServerHandlers(ipc, modelServers);
  registerToolHandlers(ipc, tools);
  registerBrainHandlers(ipc, brain);
  registerThemeHandlers(ipc, look);
  registerYoursHandlers(ipc, yours);
  registerPanelHandlers(ipc, panels);
  registerOwnCommandHandlers(ipc, ownCommands);
  app.on('before-quit', () => tools.tests.stopAll());
  registerWorktreeHandlers(ipc, worktrees);
  // A command must not go on without DRAM. `exit` also covers an end without a quit.
  app.on('before-quit', () => doneChecks.stopAll());
  process.once('exit', () => doneChecks.stopAll());

  // Secure internal bridge
  registerBridgeHandlers(ipc, stateManager, windowManager, debugLog);

  // Gateway switcher
  registerGatewaySwitcherHandlers(ipc, stateManager, windowManager, debugLog);

  debugLog('=== IPC Handlers registration complete ===');
}




