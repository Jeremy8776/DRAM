/**
 * Decides who may use DRAM's own powers (files, settings, commands): only DRAM's page itself, never a
 * frame inside it and never a page that it was led away to.
 */
interface Sender {
  senderFrame?: { url: string; parent: unknown } | null;
}

export function isTrustedSender(event: Sender): boolean {
  const frame = event?.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    const { protocol, hostname } = new URL(frame.url);
    return protocol === 'dram:' && hostname === 'app';
  } catch {
    return false;
  }
}

/**
 * Create an IPC orchestrator.
 * Note: Request throttling is intentionally disabled so settings/model flows
 * apply immediately and high-frequency channels (voice/chat streaming) are not blocked.
 * Every message is checked here, so a handler only ever serves DRAM's own page.
 * @param {import('electron').IpcMain} ipcMain
 * @param {Function} debugLog
 */
export function createIpcOrchestrator(ipcMain, debugLog) {
  return {
    handle: (channel, handler) => {
      ipcMain.handle(channel, async (event, ...args) => {
        if (!isTrustedSender(event)) {
          debugLog(`[Security] Refused ${channel} from ${event.senderFrame?.url || 'an unknown page'}`);
          throw new Error('Not allowed');
        }
        return handler(event, ...args);
      });
    },
    on: (channel, handler) => {
      ipcMain.on(channel, (event, ...args) => {
        if (!isTrustedSender(event)) {
          debugLog(`[Security] Refused ${channel} from ${event.senderFrame?.url || 'an unknown page'}`);
          return;
        }
        handler(event, ...args);
      });
    },
    removeAllListeners: (channel) => {
      ipcMain.removeAllListeners(channel);
    }
  };
}
