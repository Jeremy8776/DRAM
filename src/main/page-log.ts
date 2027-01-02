/** Puts what goes wrong in DRAM's page in the log, so that a fault that the user saw can be found later. */
import type { WebContents } from 'electron';

/** One fault that comes back again and again must not fill the log. */
const MAX_LINES = 200;
const MAX_LETTERS = 600;

export function reportPage(page: WebContents, log: (...args: unknown[]) => void): void {
  let lines = 0;
  page.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level !== 'error' || ++lines > MAX_LINES) return;
    log(`[Page] ${message.slice(0, MAX_LETTERS)} (${sourceId.split('/').pop()}:${lineNumber})`);
  });
  page.on('preload-error', (_event, _file, error) => log('[Page] The preload script failed:', error.message));
  page.on('render-process-gone', (_event, { reason, exitCode }) => log(`[Page] The page ended: ${reason} (${exitCode})`));
  page.on('unresponsive', () => log('[Page] The page does not answer.'));
  page.on('responsive', () => log('[Page] The page answers again.'));
}
