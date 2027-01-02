/**
 * What a panel says about itself in `panel.json`, and the powers that there are. Pure.
 *
 * A power is offered only when it works. There is none for the user's keys, and none may be added without asking Jeremy.
 */
import type { PanelPower } from '../../shared/types/panels.js';

export interface PanelInfo {
  name: string;
  about: string | null;
  powers: string[];
}

const MAX_NAME = 60;
const MAX_ABOUT = 200;
const MAX_POWERS = 20;
const FIELDS = ['name', 'about', 'powers'];
const NETWORK = 'network:';
/** A full name such as api.example.com. Not a number, a port, a pattern or this computer. */
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** Also the name of a folder and of a place in an address, so it holds nothing that either reads in another way. */
const ID = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,39}$/;

const POWERS: Record<string, string> = {
  'read-chat': 'Read the chat on screen: its title and every message in it.',
  'write-message': 'Add text to the message box. You still send it yourself.',
  save: 'Keep its own data, in one file of up to 1 MB. It can open no other file.'
};

export const isPanelId = (id: string): boolean => ID.test(id) && !id.includes('--');

/** The hosts that a list of powers names. */
export const hostsIn = (powers: string[]): string[] => powers.filter((power) => power.startsWith(NETWORK)).map((power) => power.slice(NETWORK.length));

function readText(value: unknown, field: string, max: number): string {
  // Marks that are not seen could make a name look like another one.
  if (typeof value !== 'string' || !value.trim() || value.length > max || /\p{C}/u.test(value)) throw new Error(`"${field}" must be text of one line, with at most ${max} characters.`);
  return value.trim();
}

function readPower(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Each power must be text.');
  if (Object.hasOwn(POWERS, value)) return value;
  const shown = JSON.stringify(value.slice(0, 80));
  if (!value.startsWith(NETWORK)) throw new Error(`DRAM does not know the power ${shown}. It knows ${Object.keys(POWERS).map((id) => `"${id}"`).join(', ')} and "network:" with the name of a server.`);
  const host = value.slice(NETWORK.length).toLowerCase();
  if (!HOST.test(host)) throw new Error(`${shown} must have the full name of one server after "network:", such as "network:api.example.com".`);
  return NETWORK + host;
}

/** Reads what the file holds. Throws with what is wrong, in words for the user. */
export function readPanel(value: unknown): PanelInfo {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('The file must be a list of names and values in { }.');
  const wrong = Object.keys(value).find((field) => !FIELDS.includes(field));
  if (wrong !== undefined) throw new Error(`DRAM does not know ${JSON.stringify(wrong.slice(0, 40))}. It knows ${FIELDS.join(', ')}.`);
  const { name, about, powers = [] } = value as Record<string, unknown>;
  if (!Array.isArray(powers) || powers.length > MAX_POWERS) throw new Error(`"powers" must be a list in [ ] of at most ${MAX_POWERS}.`);
  return {
    name: readText(name, 'name', MAX_NAME),
    about: about === undefined ? null : readText(about, 'about', MAX_ABOUT),
    powers: [...new Set(powers.map(readPower))]
  };
}

export const describePowers = (powers: string[]): PanelPower[] => powers.map((id) => ({ id, text: POWERS[id] ?? `Send data to ${id.slice(NETWORK.length)}, and get data from it.` }));

/** Two harmless powers can be one that is not. */
export function remarkOn(powers: string[]): string | null {
  const hosts = hostsIn(powers);
  return powers.includes('read-chat') && hosts.length ? `Together, these let it send your chats to ${hosts.join(', ')}.` : null;
}
