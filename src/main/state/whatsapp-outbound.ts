/**
 * Blocks or allows WhatsApp replies through deny rules in session.sendPolicy.
 *
 * Invariants:
 * - Without a choice made in DRAM, the session config is returned untouched.
 * - Only rules that match the whole channel, or one chat type, are DRAM's to remove.
 *   A narrower rule, for example one with a keyPrefix, is the user's own.
 */
const CHAT_TYPES = ['direct', 'group', 'channel'];

const isPlainObject = (value: any) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const normalize = (value: any) => String(value || '').trim().toLowerCase();

/** Returns the chat types a managed WhatsApp deny rule blocks, or [] for any other rule. */
function blockedChatTypes(rule: any): string[] {
    if (!isPlainObject(rule) || normalize(rule.action) !== 'deny' || !isPlainObject(rule.match)) return [];
    const { channel, chatType, ...narrower } = rule.match;
    if (normalize(channel) !== 'whatsapp' || Object.keys(narrower).length > 0) return [];
    if (chatType === undefined) return CHAT_TYPES;
    const type = normalize(chatType) === 'dm' ? 'direct' : normalize(chatType);
    return CHAT_TYPES.includes(type) ? [type] : [];
}

/** True when the rules block WhatsApp replies in every chat type. */
export function isOutboundBlocked(sendPolicy: any): boolean {
    const rules = Array.isArray(sendPolicy?.rules) ? sendPolicy.rules : [];
    const blocked = new Set(rules.flatMap(blockedChatTypes));
    return CHAT_TYPES.every((type) => blocked.has(type));
}

/** Applies the choice made in DRAM. Anything but true or false means the user has not chosen. */
export function applyOutboundChoice(session: any, enabled: any) {
    if (typeof enabled !== 'boolean' || isOutboundBlocked(session?.sendPolicy) === !enabled) return session;
    const sendPolicy = isPlainObject(session?.sendPolicy) ? session.sendPolicy : {};
    const rules = (Array.isArray(sendPolicy.rules) ? sendPolicy.rules : [])
        .filter((rule: any) => blockedChatTypes(rule).length === 0);
    if (!enabled) rules.push({ action: 'deny', match: { channel: 'whatsapp' } });
    return {
        ...(isPlainObject(session) ? session : {}),
        sendPolicy: { ...sendPolicy, default: String(sendPolicy.default || 'allow'), rules }
    };
}

/** True when the config file disagrees with the choice made in DRAM, for example after a manual edit. */
export function configOverridesOutboundChoice(sendPolicy: any, enabled: any): boolean {
    return typeof enabled === 'boolean' && isPlainObject(sendPolicy) && isOutboundBlocked(sendPolicy) === enabled;
}
