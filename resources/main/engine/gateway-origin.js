/**
 * Which web addresses may talk to the engine's gateway.
 *
 * DRAM needs only its own. Until 01/2027 it wrote `*`, which some versions of the engine read as "every web page".
 *
 * Invariant: a list of the user's own is kept, and so is `*` on a gateway that other computers can reach, because
 * there the user may open the engine's web page from an address that DRAM does not know.
 */

/** What DRAM says it is when it connects. */
export const DRAM_ORIGIN = 'http://localhost';

const isLocalOnly = ({ bind, tailscale } = {}) => (!bind || bind === 'loopback') && (!tailscale?.mode || tailscale.mode === 'off');

/** The list for this `gateway` part of the config. */
export function allowedOrigins(gateway) {
  const list = gateway?.controlUi?.allowedOrigins;
  if (!Array.isArray(list) || list.length === 0) return [DRAM_ORIGIN];
  const isEveryone = list.length === 1 && list[0] === '*';
  return isEveryone && isLocalOnly(gateway) ? [DRAM_ORIGIN] : list;
}
