/**
 * Decides who may message the WhatsApp channel (channels.whatsapp.dmPolicy).
 *
 * Invariants:
 * - Without a policy chosen in DRAM, the WhatsApp config is returned untouched.
 * - The `*` sender is only added when the user chose `open` in DRAM. Any other choice
 *   removes it, because OpenClaw lets everyone in on `*` under allowlist and pairing too.
 * - A missing WhatsApp block is never created: that user has not set up WhatsApp.
 */
const DM_POLICIES = new Set(['pairing', 'allowlist', 'open', 'disabled']);

const isPlainObject = (value: any) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Returns a valid policy, or '' when the value is empty or unknown. Never falls back to `open`. */
export function normalizeDmPolicy(rawValue: any): string {
    const policy = String(rawValue || '').trim().toLowerCase();
    return DM_POLICIES.has(policy) ? policy : '';
}

function withPolicy(entry: any, policy: string) {
    const next = { ...entry, dmPolicy: policy };
    if (policy !== 'open' && !Array.isArray(entry.allowFrom)) return next;
    const senders = (Array.isArray(entry.allowFrom) ? entry.allowFrom : [])
        .map((sender: any) => String(sender || '').trim())
        .filter((sender: string) => sender && sender !== '*');
    if (policy === 'open') next.allowFrom = [...senders, '*'];
    else if (senders.length > 0) next.allowFrom = senders;
    else delete next.allowFrom; // An account without its own list uses the channel's list.
    return next;
}

/** Applies the policy chosen in DRAM to the WhatsApp block and to each of its accounts. */
export function applyDmPolicy(whatsapp: any, chosenPolicy: any) {
    const policy = normalizeDmPolicy(chosenPolicy);
    if (!policy || !isPlainObject(whatsapp)) return whatsapp;
    const next = withPolicy(whatsapp, policy);
    if (isPlainObject(whatsapp.accounts)) {
        next.accounts = Object.fromEntries(Object.entries(whatsapp.accounts).map(([id, account]) => (
            [id, isPlainObject(account) ? withPolicy(account, policy) : account]
        )));
    }
    return next;
}

/** True when the config names a policy other than the one chosen in DRAM, for example after a manual edit. */
export function configOverridesDmPolicy(whatsapp: any, chosenPolicy: any): boolean {
    if (!isPlainObject(whatsapp)) return false;
    const accounts = isPlainObject(whatsapp.accounts) ? Object.values(whatsapp.accounts) : [];
    return [whatsapp, ...accounts]
        .map((entry: any) => normalizeDmPolicy(entry?.dmPolicy))
        .some((policy) => policy && policy !== normalizeDmPolicy(chosenPolicy));
}
