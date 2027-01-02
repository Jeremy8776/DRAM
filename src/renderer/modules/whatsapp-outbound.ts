/**
 * Reads whether WhatsApp replies are on from the stored settings.
 * Kept free of DOM imports so tests can load it.
 */

/** The user's choice, or what the config of the engine does while there is none. The engine allows replies by default. */
export function isWhatsappOutboundEnabled(s: Record<string, any>): boolean {
    const chosen = s?.['settings.whatsappOutboundEnabled'] ?? s?.settings?.whatsappOutboundEnabled;
    return typeof chosen === 'boolean' ? chosen : s?.whatsappOutboundAllowed !== false;
}
