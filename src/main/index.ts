/**
 * DRAM Desktop - Main Process Entry Point
 * Uses bundled engine from extraResources
 */
import { app, BrowserWindow, ipcMain, Menu, protocol, shell, dialog } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// Global error handlers
process.on('uncaughtException', (err: any) => {
  console.error('[Main] Uncaught Exception:', err.message);
  if (err.code === 'EPIPE' || err.message?.includes('EPIPE')) {
    console.error('[Main] EPIPE error - a pipe/stream was closed unexpectedly');
    return;
  }
  try {
    const logPath = path.join(app.getPath('userData'), 'crash.log');
    require('fs').appendFileSync(logPath, `[${new Date().toISOString()}] FATAL: ${err.message}\n${err.stack}\n\n`);
  } catch { /* ignore */ }
  console.error('[Main] Stack:', err.stack);
});

process.on('unhandledRejection', (reason: any, promise) => {
  console.error('[Main] Unhandled Rejection at:', promise, 'reason:', reason);
});

import { WindowManager } from './window-manager.js';
import { debugLog, registerIpcHandlers } from './ipc-handlers.js';
import { serveApp } from './app-protocol.js';
import { securePages } from './page-security.js';
import { startOwnCommands } from './own-commands/start-own-commands.js';
import { limitPanels } from './panels/panel-guests.js';
import { startPanels } from './panels/start-panels.js';
import { startThemes } from './themes/start-themes.js';
import { SAFE_MODE, startYours } from './yours/start-yours.js';
import { TrayManager } from './tray.js';
import { SecureStorage } from './secure-storage.js';
import { AutoUpdater } from './auto-updater.js';
import { getStateManager } from './state/state-manager.js';
import { backendRegistry } from './engine/backends/backend-registry.js';
import { getPerformanceMonitor } from './performance-monitor.js';
import { getTokenManager } from './token-manager.js';

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  let windowManager;
  let secureStorage;
  let autoUpdater;
  let trayManager;
  let look;
  let panels;
  let quitCleanupStarted = false;
  let processCleanupBound = false;

  // Before the first page, or it does not count.
  limitPanels(app);

  // Windows shows notifications only for an app with a name. This one is on the shortcut that the installer makes.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.dram.desktop' : process.execPath);

  const forceStopEngines = () => {
    for (const engine of backendRegistry.getUsedEngines()) {
      try {
        engine.forceStop?.();
      } catch (err) {
        console.warn('[Main] Forced engine cleanup failed:', err.message);
      }
    }
  };

  async function initialize() {
    try {
      // 1. The address of the interface, and the limits of every page
      const rendererDir = path.resolve(__dirname, '../renderer');
      const appRootDir = path.resolve(__dirname, '../..');
      serveApp(protocol, {
        rendererDir,
        // Addresses outside the interface's own folder. `shared/` holds code that main uses too.
        otherDirs: { resources: path.resolve(appRootDir, 'resources'), shared: path.resolve(__dirname, '../shared') },
        // Without a version it is a page that starts, where a try of another theme is over.
        themeCss: async (isStart) => {
          if (isStart) await look.themes.endTry();
          return look.themes.css();
        }
      });
      securePages(app, shell, () => panels.guests);

      // 3. System Components
      secureStorage = new SecureStorage();
      await secureStorage.initialize();

      // 3a. Initialize Performance Monitor & Token Manager
      const perfMonitor = getPerformanceMonitor();
      perfMonitor.startTimer('app:startup');
      perfMonitor.startRecording(10000); // Record every 10 seconds

      getTokenManager(secureStorage);
      console.log('[Main] Token manager initialized');

      // 4. Build UI
      windowManager = new WindowManager(secureStorage);

      // 4a. State Management
      const stateManager = getStateManager(secureStorage, windowManager);
      await stateManager.initialize();

      // Before the first window, which already has the colours of the theme.
      const readsFile = !process.argv.includes(SAFE_MODE);
      look = await startThemes({ stateManager, windowManager, readsFolder: readsFile, debugLog, onLook: () => panels?.guests.tellLook() });
      const yours = await startYours({ stateManager, windowManager, readsFile, debugLog });

      panels = await startPanels({ stateManager, windowManager, readsFolder: readsFile, look: () => look.themes.css(), rendererDir, debugLog });

      const ownCommands = await startOwnCommands({ windowManager, readsFolder: readsFile, debugLog });

      registerIpcHandlers(ipcMain, stateManager, windowManager, { look, yours, panels, ownCommands }, () => autoUpdater || null);
      Menu.setApplicationMenu(null);

      await windowManager.createMainWindow();

      // 5. Background Tasks
      const minimizeToTray = stateManager.get('settings.minimizeToTray');
      if (minimizeToTray) trayManager = new TrayManager(windowManager);

      if (app.isPackaged) {
        autoUpdater = new AutoUpdater(windowManager, stateManager.secureStorage);
        autoUpdater.checkForUpdates({ reason: 'startup' });
      }

      // 6. Background start of the selected engine
      setTimeout(() => {
        try {
          console.log('[Main] Triggering background engine initialization...');
          const engine = backendRegistry.getCurrentEngine();
          if (!engine) return;
          perfMonitor.startTimer('engine:initialize');

          backendRegistry.startEngine(engine).then(async () => {
            const initTime = perfMonitor.endTimer('engine:initialize');
            const startupTime = perfMonitor.endTimer('app:startup');
            console.log(`[Main] Engine initialized in ${Math.round(initTime)}ms`);
            console.log(`[Main] Total startup time: ${Math.round(startupTime)}ms`);

            // Save gateway token to secure storage for renderer access
            const embeddedToken = engine.getEmbeddedToken?.();
            if (embeddedToken) {
              const secureStorage = new SecureStorage();
              await secureStorage.set('gateway.token', embeddedToken);
              console.log('[Main] Gateway token saved to secure storage');
            }

            // Log performance metrics
            const metrics = perfMonitor.getHealthStatus();
            console.log('[Main] Performance status:', metrics.status);
          }).catch(err => {
            console.error('[Main] Background engine init failed:', err.message);
          });
        } catch (e) {
          console.error('[Main] Failed to start background init:', e);
        }
      }, 500);

      if (!processCleanupBound) {
        processCleanupBound = true;
        process.once('SIGINT', forceStopEngines);
        process.once('SIGTERM', forceStopEngines);
        process.once('exit', forceStopEngines);
      }
    } catch (err) {
      console.error('Boot Error:', err);
      // Only show dialog for non-EPIPE errors
      if (err.code !== 'EPIPE' && !err.message?.includes('EPIPE')) {
        dialog.showErrorBox('DRAM Boot Failure', err.message);
      }
    }
  }

  app.whenReady().then(initialize);

  app.on('second-instance', () => {
    if (windowManager) windowManager.focusMainWindow();
  });

  app.on('window-all-closed', async () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (quitCleanupStarted) return;
    quitCleanupStarted = true;
    event.preventDefault();

    (async () => {
      try {
        if (trayManager) {
          trayManager.destroy();
          trayManager = null;
        }
        if (autoUpdater) {
          autoUpdater.dispose();
        }

        await Promise.race([
          Promise.allSettled(backendRegistry.getUsedEngines().map((engine) => engine.shutdown())),
          new Promise((resolve) => setTimeout(resolve, 2000))
        ]);

        forceStopEngines();
      } catch (err) {
        console.warn('[Main] Quit cleanup failed:', err.message);
      } finally {
        app.exit(0);
      }
    })();
  });

  app.on('will-quit', () => {
    forceStopEngines();
  });

  app.on('quit', () => {
    forceStopEngines();
  });

  app.on('activate', () => {
    if (windowManager && BrowserWindow.getAllWindows().length === 0) {
      windowManager.createMainWindow();
    }
  });
}
