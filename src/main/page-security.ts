/** What every page of DRAM may load, open and ask for. Panels have their own, stricter limits (panels/panel-guests.ts). */
import type { App, Shell } from 'electron';
import type { PanelGuests } from './panels/panel-guests.js';

/** Call before the first window. */
export function securePages(app: App, shell: Shell, guests: () => Pick<PanelGuests, 'watch' | 'lock'>): void {
  const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  const isInternalUrl = (urlStr) => {
    try {
      const url = new URL(urlStr);
      if (url.protocol === 'dram:' && url.hostname === 'app') return true;
      if ((url.protocol === 'http:' || url.protocol === 'https:') &&
        loopbackHosts.has(url.hostname) &&
        url.port === '18789') {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const isSafeExternalUrl = (urlStr) => {
    try {
      const url = new URL(urlStr);
      return ['http:', 'https:', 'mailto:'].includes(url.protocol);
    } catch {
      return false;
    }
  };

  const openExternalSafely = (url) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch(err => {
        console.warn('[Security] Failed to open external URL:', err.message);
      });
    } else {
      console.warn(`[Security] Blocked unsafe external URL: ${url}`);
    }
  };

  app.on('web-contents-created', (_event, contents) => {
    // A panel has its own session, with no way out at all.
    if (contents.getType() === 'webview') {
      guests().lock(contents);
      return;
    }
    guests().watch(contents);

    // Block popups and only open explicit external links safely.
    contents.setWindowOpenHandler(({ url }) => {
      if (!isInternalUrl(url)) {
        openExternalSafely(url);
      }
      return { action: 'deny' };
    });

    // Security: Block navigation away from the app
    contents.on('will-navigate', (event, url) => {
      if (!isInternalUrl(url)) {
        console.warn(`[Security] Blocked navigation attempt to: ${url}`);
        event.preventDefault();
        openExternalSafely(url);
      }
    });

    contents.on('will-redirect', (event, url) => {
      if (!isInternalUrl(url)) {
        console.warn(`[Security] Blocked redirect attempt to: ${url}`);
        event.preventDefault();
        openExternalSafely(url);
      }
    });

    const allowedPermissions = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write']);
    const isTrustedOrigin = (origin) => isInternalUrl(origin);

    contents.session.setPermissionRequestHandler((webContents, permission, callback, details: any) => {
      const requestingUrl = details?.requestingUrl || details?.embeddingOrigin || webContents.getURL();
      callback(isTrustedOrigin(requestingUrl) && allowedPermissions.has(permission));
    });

    contents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details: any) => {
      const origin = requestingOrigin || details?.embeddingOrigin || webContents?.getURL?.() || '';
      return isTrustedOrigin(origin) && allowedPermissions.has(permission);
    });

    // Set CSP
    contents.session.webRequest.onHeadersReceived((details, callback) => {
      // Keep gateway-owned responses untouched.
      if (details.url.startsWith('http://127.0.0.1:18789')) {
        return callback({ responseHeaders: details.responseHeaders });
      }

      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self' dram:; " +
            "script-src 'self' 'unsafe-inline' dram: blob:; " +
            "style-src 'self' 'unsafe-inline' dram:; " +
            "img-src 'self' data: blob: dram: https:; " +
            "font-src 'self' data: dram:; " +
            "connect-src 'self' dram: " +
            'http://127.0.0.1:18789 http://localhost:18789 ' +
            'ws://127.0.0.1:18789 ws://localhost:18789 ' +
            'wss://127.0.0.1:18789 wss://localhost:18789 ' +
            'https://*.google.com https://www.google.com; ' +
            "frame-src 'self' dram: " +
            'blob: data: http://127.0.0.1:18789 http://localhost:18789; ' +
            "media-src 'self' data: blob: dram:; " +
            "object-src 'none'; " +
            "frame-ancestors 'none'; " +
            "base-uri 'self'; " +
            "form-action 'self';"
          ]
        }
      });
    });
  });
}
