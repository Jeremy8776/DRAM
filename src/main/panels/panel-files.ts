/**
 * Reads a panel's folder into memory, all at once.
 *
 * Invariant: what is shown is what was read here, and `version` stands for exactly that. So a file that changes after
 * the user said yes never runs under that yes.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { readPanel } from './panel-format.js';
import type { PanelInfo } from './panel-format.js';

export const MANIFEST = 'panel.json';
export const START_PAGE = 'index.html';
/** DRAM gives every panel its own files under this name. */
export const DRAM_FOLDER = 'dram';
const MAX_FILES = 300;
const MAX_BYTES = 10 * 1024 * 1024;

export interface PanelContent {
  version: string;
  info: PanelInfo;
  /** By its place in the folder, with "/". */
  files: Map<string, Buffer>;
}

async function list(folder: string, inside = ''): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await fs.readdir(path.join(folder, inside), { withFileTypes: true })) {
    // Git and editors keep their own things under such names. They are not part of the panel.
    if (entry.name.startsWith('.')) continue;
    const place = inside ? `${inside}/${entry.name}` : entry.name;
    if (place.toLowerCase() === DRAM_FOLDER) throw new Error(`"${DRAM_FOLDER}" is the name for DRAM's own files in a panel. Give yours another name.`);
    if (entry.isDirectory()) found.push(...await list(folder, place));
    else if (entry.isFile()) found.push(place);
    else throw new Error(`"${place}" is a link to another place. A panel can have only files of its own.`);
    if (found.length > MAX_FILES) throw new Error(`It has more than ${MAX_FILES} files.`);
  }
  return found;
}

export async function readContent(folder: string): Promise<PanelContent> {
  const files = new Map<string, Buffer>();
  const hash = createHash('sha256');
  let size = 0;
  try {
    for (const place of (await list(folder)).sort()) {
      const file = path.join(folder, place);
      size += (await fs.stat(file)).size;
      if (size > MAX_BYTES) throw new Error(`Its files are larger than ${MAX_BYTES / 1024 / 1024} MB together.`);
      const data = await fs.readFile(file);
      files.set(place, data);
      hash.update(`${JSON.stringify(place)}:${createHash('sha256').update(data).digest('hex')}\n`);
    }
  } catch (err) {
    throw err.code ? new Error(`DRAM cannot read its files (${err.code}).`) : err;
  }
  const manifest = files.get(MANIFEST);
  if (!manifest) throw new Error(`It has no ${MANIFEST}.`);
  if (!files.has(START_PAGE)) throw new Error(`It has no ${START_PAGE}.`);
  let json: unknown;
  try {
    json = JSON.parse(manifest.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`${MANIFEST} is not correct JSON: ${err.message}`);
  }
  try {
    return { version: hash.digest('hex'), info: readPanel(json), files };
  } catch (err) {
    throw new Error(`${MANIFEST}: ${err.message}`);
  }
}
