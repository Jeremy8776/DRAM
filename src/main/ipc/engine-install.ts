/** Installs and backs up the engine that new chats use, for an engine that DRAM can install. */
import type { EngineInstall } from '../engine/backends/backend-registry.js';
import { backendRegistry } from '../engine/backends/backend-registry.js';

export function registerEngineInstallHandlers(ipc): void {
  const ask = <T>(run: (install: EngineInstall, name: string) => Promise<T>): Promise<T> => {
    const engine = backendRegistry.getCurrentEngine();
    const install = engine?.getInstall?.();
    if (!engine || !install) throw new Error(`DRAM does not install ${engine?.name || 'this engine'}`);
    return run(install, engine.name);
  };
  ipc.handle('engine:discover', () => ask(async (install, name) => ({ name, repairCommand: install.repairCommand, ...await install.discover() })));
  ipc.handle('engine:install', (_event, version = 'latest') => ask((install) => install.install(version)));
  ipc.handle('engine:getVersions', () => ask((install) => install.getAvailableVersions()));
  ipc.handle('engine:createBackup', () => ask((install) => install.createBackup()));
  ipc.handle('engine:listBackups', () => ask((install) => install.listBackups()));
  ipc.handle('engine:restoreBackup', (_event, backupPath) => ask((install) => install.restoreBackup(backupPath)));
}
