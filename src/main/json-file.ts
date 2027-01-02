/** Writes a JSON file that the user also edits by hand. */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';

/** Written in the way the file was: its indent, its line ends and its first bytes. */
export function layOut(before: string, value: unknown): string {
  const indent = before.match(/^[\uFEFF\s]*\{\r?\n([ \t]+)/)?.[1] ?? '  ';
  const text = `${JSON.stringify(value, null, indent)}\n`;
  return (before.startsWith('\uFEFF') ? '\uFEFF' : '') + (before.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
}

/** Beside the real file first, so that a crash cannot leave half a list. A link stays a link. */
export async function writeWhole(file: string, text: string): Promise<void> {
  const real = await fs.realpath(file).catch(() => file);
  const draft = `${real}.${randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(real), { recursive: true });
    const mode = await fs.stat(real).then((stat) => stat.mode & 0o777, () => 0o600);
    await fs.writeFile(draft, text, { mode });
    await fs.rename(draft, real);
  } catch (err) {
    throw new Error(`DRAM could not write ${file} (${err.code ?? err.message}). Nothing changed.`);
  } finally {
    // Not every system calls a draft that was never made "gone". What went wrong first is what the user must read.
    await fs.rm(draft, { force: true }).catch(() => undefined);
  }
}
