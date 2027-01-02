/** Runs a script in Electron, for what only a real browser can show. The script writes `result.json` in `root`. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A server without a screen cannot open a window, not even a hidden one. */
export const cannotRun = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? 'There is no screen here' : false;

export async function runInElectron(script) {
  const root = mkdtempSync(path.join(tmpdir(), 'dram-electron-'));
  const electron = createRequire(import.meta.url)('electron');
  let said = '';
  try {
    const { ELECTRON_RUN_AS_NODE: _not, ...env } = process.env;
    const child = spawn(electron, [path.join(import.meta.dirname, script), root], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { said += data; });
    await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
    const file = path.join(root, 'result.json');
    if (!existsSync(file)) throw new Error(`Electron gave no result.\n${said.slice(-2000)}`);
    const result = JSON.parse(readFileSync(file, 'utf8'));
    if (result.error) throw new Error(`${result.error}\n${said.slice(-2000)}`);
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
