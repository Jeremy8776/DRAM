/**
 * Reads whether WhatsApp replies are on from the stored settings.
 * Kept free of DOM imports so tests can load it.
 */

/** The user's choice, or what the OpenClaw config does while there is none. OpenClaw allows replies by default. */
export function isWhatsappOutboundEnabled(s: Record<string, any>): boolean {
    const chosen = s?.['settings.whatsappOutboundEnabled'] ?? s?.settings?.whatsappOutboundEnabled;
    return typeof chosen === 'boolean' ? chosen : s?.whatsappOutboundAllowed !== false;
}
