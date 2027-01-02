/** DRAM's own log file, `dram-debug.log` in its data folder. A large one is put aside at the next start. */
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { emitLogLine } from './log-bus.js';
import { logLine, putAside } from './log-file.js';

let file: string | null = null;

export function debugLog(...args: unknown[]): void {
  try {
    const line = logLine(args);
    console.log(line);
    emitLogLine(line);
    if (!file) {
      const log = path.join(app.getPath('userData'), 'dram-debug.log');
      file = log;
      putAside(log);
    }
    fs.appendFileSync(file, `${line}\n`);
  } catch { /* A log that cannot be written must not stop DRAM. */ }
}
