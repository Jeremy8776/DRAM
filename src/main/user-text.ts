/** Checks for what the user, or someone they got a file from, wrote in a file for DRAM. Pure. */

/** Also the name of a file and of a place in an address, so it holds nothing that either reads in another way. */
const PLAIN_NAME = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,39}$/;

export const isPlainName = (name: string): boolean => PLAIN_NAME.test(name) && !name.includes('--');

export function readOneLine(value: unknown, field: string, max: number): string {
  // Marks that are not seen could make a name look like another one.
  if (typeof value !== 'string' || !value.trim() || value.length > max || /\p{C}/u.test(value)) throw new Error(`"${field}" must be text of one line, with at most ${max} characters.`);
  return value.trim();
}
