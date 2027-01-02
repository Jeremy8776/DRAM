/**
 * The words and the size of DRAM's log file. Apart from debug-log.ts, so that it needs no Electron.
 *
 * Invariant: no key and no phone number is written whole, whoever said it.
 */
import fs from 'fs';
import { stripVTControlCharacters } from 'util';
import { redactObject, redactSensitiveText } from './redact.js';

const MAX_BYTES = 2 * 1024 * 1024;
const PHONE = /\+\d{5,12}(\d{3})\b/g;

/** What goes in the log for these words. Pure. */
export const logLine = (args: unknown[], now = new Date()): string => `[${now.toISOString()}] ${args
  .map((arg) => (arg && typeof arg === 'object' ? JSON.stringify(redactObject(arg)) : redactSensitiveText(stripVTControlCharacters(String(arg)))))
  .join(' ').replace(PHONE, '+...$1')}`;

/** Keeps one older file beside it. */
export function putAside(log: string, maxBytes = MAX_BYTES): void {
  const size = fs.statSync(log, { throwIfNoEntry: false })?.size ?? 0;
  if (size > maxBytes) fs.renameSync(log, log.replace(/\.log$/, '.old.log'));
}
