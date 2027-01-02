/**
 * DRAM Desktop - Window Manager
 * 
 * Handles BrowserWindow creation with security best practices.
 * All windows use context isolation and disabled node integration.
 */

import { BrowserWindow, screen } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { debugLog } from './debug-log.js';
import { reportPage } from './page-log.js';
import { placeWindow, SMALLEST } from './window-place.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The page shows through, so that the buttons never stand in a block of another colour. */
const TITLE_BAR = '#00000000';
const TITLE_BAR_HEIGHT = 48;
const PLACE = 'window.bounds';

export class WindowManager {
  secureStorage: any;
  windows: Set<BrowserWindow>;
  settingsWindow: BrowserWindow | null;
  mainWindow: BrowserWindow | null;
  /** What the system draws itself: the window before the page is there, and its buttons. */
  look = { background: '#000000', muted: '#8e8e93' };
  /** The size of everything on the page, from the user's layout. */
  zoom = 1;
  private placeKept: Promise<unknown> = Promise.resolve();
  /** A minimised window does not say that it was maximised. */
  private wasMaximized = false;

  constructor(secureStorage) {
    this.secureStorage = secureStorage;
    this.windows = new Set<BrowserWindow>();
    this.settingsWindow = null;
    this.mainWindow = null;
  }

  /**
   * Get secure webPreferences for all windows
   * Following Electron security checklist
   */
  getSecureWebPreferences() {
    return {
      // Security: Isolate renderer from Node.js
      nodeIntegration: false,

      // Security: Enable context isolation (default since Electron 12)
      contextIsolation: true,

      // Security: Enable sandbox (default since Electron 20)
      sandbox: true,

      // Security: Disable remote module
      enableRemoteModule: false,

      // Security: Use preload script for safe API exposure
      preload: path.join(__dirname, '../preload/index.cjs'),

      // Only for the user's panels. Any other page in a webview is refused (panels/panel-guests.ts).
      webviewTag: true,

      // Security: Don't allow running insecure content
      allowRunningInsecureContent: false,

      // Enable spellcheck
      spellcheck: true,

      // Disable experimental features
      experimentalFeatures: false
    };
  }

  /** Follows the theme. `setTitleBarOverlay` is not there on macOS, which draws its own buttons. */
  setLook({ background, muted }: { background: string; muted: string }) {
    this.look = { background, muted };
    for (const win of this.windows) {
      if (win.isDestroyed()) continue;
      win.setBackgroundColor(background);
      win.setTitleBarOverlay?.(this.titleBar());
    }
  }

  setZoom(zoom: number) {
    this.zoom = zoom;
    for (const win of this.windows) {
      if (win.isDestroyed()) continue;
      win.webContents.setZoomFactor(zoom);
      win.setTitleBarOverlay?.(this.titleBar());
    }
  }

  /** As high as the top row of the page, which grows with the zoom. */
  private titleBar() {
    return { color: TITLE_BAR, symbolColor: this.look.muted, height: Math.round(TITLE_BAR_HEIGHT * this.zoom) };
  }

  /**
   * Create a main application window
   */
  async createMainWindow(options: any = {}) {
    const { sessionKey } = options;

    const first = screen.getPrimaryDisplay();
    const others = screen.getAllDisplays().filter(({ id }) => id !== first.id);
    const { bounds, isMaximized } = placeWindow(await this.secureStorage.get(PLACE), [first, ...others].map(({ workArea }) => workArea));

    const win = new BrowserWindow({
      ...bounds,
      minWidth: SMALLEST.width,
      minHeight: SMALLEST.height,
      title: 'DRAM',
      icon: path.join(__dirname, '../../resources/png/icon-256.png'),
      backgroundColor: this.look.background,
      // Shown below, in its full size at once when it was maximised.
      show: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: this.titleBar(),
      autoHideMenuBar: true,
      webPreferences: { ...this.getSecureWebPreferences(), zoomFactor: this.zoom }
    });
    // The browser keeps the last zoom of a page by itself, and would bring it back.
    win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(this.zoom));

    reportPage(win.webContents, debugLog);

    this.windows.add(win);

    // Store mainWindow reference so settings can be modal
    if (this.windows.size === 1) {
      this.mainWindow = win;
    }

    // With more windows, the last one counts.
    win.on('close', () => { if (this.windows.size === 1) void this.keepPlace(); });
    win.on('closed', () => {
      this.windows.delete(win);
      if (this.mainWindow === win) {
        this.mainWindow = null;
      }
    });

    this.wasMaximized = false;
    win.on('maximize', () => { this.wasMaximized = true; });
    win.on('unmaximize', () => { this.wasMaximized = false; });
    if (isMaximized) win.maximize();
    win.show();
    win.focus();

    // Load custom DRAM UI
    const isDev = process.argv.includes('--dev');
    let uiUrl = 'dram://app/index.html';
    if (sessionKey) {
      uiUrl += `?session=${encodeURIComponent(sessionKey)}`;
    }

    console.log('Loading DRAM UI from:', uiUrl);

    try {
      await win.loadURL(uiUrl);
      console.log('DRAM UI loaded successfully');

      if (isDev) {
        win.webContents.openDevTools({ mode: 'undocked' });

        // Restore DevTools shortcuts
        win.webContents.on('before-input-event', (event, input) => {
          if (input.type === 'keyDown') {
            if ((input.control && input.shift && input.key.toLowerCase() === 'i') || input.key === 'F12') {
              win.webContents.toggleDevTools();
              event.preventDefault();
            }
            if ((input.control || input.meta) && input.key.toLowerCase() === 'r') {
              win.webContents.reload();
              event.preventDefault();
            }
          }
        });
      }
    } catch (err) {
      console.error('Failed to load DRAM UI:', err);
    }

    return win;
  }

  /** Keeps where the window is, for the next start. Without a window, it waits for what was being written. */
  keepPlace(): Promise<unknown> {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      const place = { ...win.getNormalBounds(), isMaximized: win.isMinimized() ? this.wasMaximized : win.isMaximized() };
      this.placeKept = this.secureStorage.set(PLACE, place).catch((err) => console.warn('[WindowManager] Failed to save the place of the window:', err.message));
    }
    return this.placeKept;
  }

  /**
   * Open settings view inside the main window
   */
  async createSettingsWindow() {
    console.log('WindowManager: open settings view requested');

    // Close legacy settings window if it exists
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.close();
      this.settingsWindow = null;
    }

    const win = this.mainWindow || this.getMainWindow();
    if (!win) {
      console.warn('WindowManager: No main window available to open settings');
      return null;
    }

    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();

    this.sendToRenderer('ui:open-settings');
    return win;
  }

  /**
   * Focus main window (bring to front)
   */
  focusMainWindow() {
    const win = Array.from(this.windows)[0];
    if (win) {
      if (win.isMinimized()) {
        win.restore();
      }
      win.focus();
    }
  }

  /**
   * Get main window instance (returns the first one if multiple exist)
   */
  getMainWindow() {
    return Array.from(this.windows)[0] || null;
  }

  /**
   * Send message to all main windows
   */
  sendToRenderer(channel, ...args) {
    // Ensure all args are serializable
    const safeArgs = args.map(arg => {
      if (typeof arg === 'object' && arg !== null) {
        try {
          return JSON.parse(JSON.stringify(arg));
        } catch (e) {
          console.warn('[WindowManager] Non-serializable arg, skipping:', e.message);
          return null;
        }
      }
      return arg;
    });

    for (const win of this.windows) {
      try {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          if (win.webContents.isLoading()) continue;
          win.webContents.send(channel, ...safeArgs);
        }
      } catch (err) {
        if (err.code !== 'EPIPE' && !err.message?.includes('EPIPE')) {
          console.error('[WindowManager] Send error:', err.message);
        }
      }
    }
  }
}
