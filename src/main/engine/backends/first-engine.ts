/**
 * Which engine DRAM has when it starts.
 *
 * Nothing may start before the user has chosen. The first page promises that, and an engine writes in a folder of
 * its own as soon as it starts. So a new user has no engine at all until then: any request that the page makes is
 * refused, and there is nothing to stop at the end.
 */

/** Set at the first start of a new user. Without it, the settings of that user would look like those of an older one. */
export const WAITS_KEY = 'waitsForAgent';

interface Known {
  /** The choice that is saved, if any. */
  saved: unknown;
  hasEngine(id: string): boolean;
  /** True when DRAM has no settings yet, or when it had none the first time. */
  isNewUser: boolean;
  /** What DRAM always started before it asked. Someone who used it then keeps it. */
  before: string;
}

/** The id, or null when the user has not chosen. */
export function engineAtLaunch({ saved, hasEngine, isNewUser, before }: Known): string | null {
  if (typeof saved === 'string' && hasEngine(saved)) return saved;
  return isNewUser ? null : before;
}
