/**
 * DRAM IPC - OpenClaw Engine Lifecycle Registration
 */
import { OpenClawManager } from './openclaw-manager.js';

/**
 * Register IPC handlers for OpenClaw discovery and management.
 */
export function registerOpenClawHandlers(ipc, _stateManager, _windowManager, debugLog) {
  const manager = new OpenClawManager(debugLog);

  // Discovery and Installation
  ipc.handle('openclaw:discover', () => manager.discover());
  ipc.handle('openclaw:install', (_event, version = 'latest') => manager.install(version));
  ipc.handle('openclaw:getVersions', () => manager.getAvailableVersions());

  // Backup and Restore
  ipc.handle('openclaw:createBackup', () => manager.createBackup());
  ipc.handle('openclaw:listBackups', () => manager.listBackups());
  ipc.handle('openclaw:restoreBackup', (_event, backupPath) => manager.restoreBackup(backupPath));
}
