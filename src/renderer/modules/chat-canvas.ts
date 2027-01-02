/**
 * Shows a page that an agent made in the canvas, as soon as the reply is finished.
 *
 * Invariants:
 * - The reply itself stays as the agent wrote it. The canvas gets a copy.
 * - Only a page opens by itself, because only a page has something to see. Other code has a button for it.
 * - It never takes the place of a panel that the user has open.
 */
import { splitProposals } from '../../shared/reply-proposals.js';
import { isOtherPanelOpen } from './side-panels.js';

const CANVAS_COMMAND = 'canvas';
const MAX_KNOWN = 200;
const shownRuns = new Set<string>();

/** The web page in a reply, or null. */
export function pageIn(content: unknown): string | null {
    // A proposed skill is a code block too, but it has a row of its own below the reply.
    const { text } = splitProposals(String(content || ''));
    const page = /(?<!`)(`{3,})html?\b[^\n]*\n([\s\S]*?)\1/i.exec(text)?.[2] ?? /<html[\s\S]*<\/html>/i.exec(text)?.[0];
    return page?.trim() || null;
}

export async function maybeRenderAssistantCanvas(runId: string, content: string, isCurrentTab: boolean): Promise<void> {
    if (!runId || !isCurrentTab || shownRuns.has(runId) || isOtherPanelOpen(CANVAS_COMMAND)) return;
    const page = pageIn(content);
    if (!page) return;
    if (shownRuns.size >= MAX_KNOWN) shownRuns.delete(shownRuns.values().next().value!);
    shownRuns.add(runId);
    try {
        const { pushToCanvas } = await import('./canvas.js');
        await pushToCanvas(page, { type: 'html' });
    } catch (err) {
        console.warn('[Chat] Auto-canvas push failed:', err?.message || err);
    }
}
