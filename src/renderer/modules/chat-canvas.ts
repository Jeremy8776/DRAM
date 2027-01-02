/**
 * Shows the code of a finished reply in the canvas.
 *
 * Invariant: the reply itself stays as the agent wrote it. The canvas gets a copy of its longest code block.
 */
import { splitProposals } from '../../shared/reply-proposals.js';

const renderedCanvasRuns = new Set<string>();
const MAX_RENDERED_CANVAS_RUNS = 200;

function trackCanvasRenderRun(runId) {
    if (!runId) return;
    if (renderedCanvasRuns.size >= MAX_RENDERED_CANVAS_RUNS) {
        const first = renderedCanvasRuns.values().next().value;
        if (first) renderedCanvasRuns.delete(first);
    }
    renderedCanvasRuns.add(runId);
}

export function normalizeCanvasLanguageTag(language) {
    const lower = String(language || '').trim().toLowerCase();
    if (!lower) return 'text';
    if (lower === 'py') return 'python';
    if (lower === 'js') return 'javascript';
    if (lower === 'ts') return 'typescript';
    if (lower === 'sh' || lower === 'shell') return 'bash';
    if (lower === 'yml') return 'yaml';
    return lower;
}

export function extractCanvasPayloadFromMessage(content) {
    // A proposed skill is a code block too, but it has a row of its own below the reply.
    const { text } = splitProposals(String(content || ''));
    if (!text.trim()) return null;

    const htmlFenceRegex = /```(?:html|htm)\b[^\n]*\n([\s\S]*?)```/gi;
    const htmlFenceMatch = htmlFenceRegex.exec(text);
    if (htmlFenceMatch?.[1]?.trim()) {
        return {
            type: 'html',
            content: htmlFenceMatch[1].trim()
        };
    }

    const fullHtmlRegex = /<html[\s\S]*<\/html>/i;
    const fullHtmlMatch = text.match(fullHtmlRegex);
    if (fullHtmlMatch?.[0]?.trim()) {
        return {
            type: 'html',
            content: fullHtmlMatch[0].trim()
        };
    }

    const codeFenceRegex = /```([a-zA-Z0-9_+.-]*)[^\n]*\n([\s\S]*?)```/g;
    let best = null;
    let match;
    while ((match = codeFenceRegex.exec(text)) !== null) {
        const rawLanguage = String(match[1] || '').trim();
        const body = String(match[2] || '').trim();
        if (!body) continue;
        if (!best || body.length > best.content.length) {
            best = {
                type: normalizeCanvasLanguageTag(rawLanguage) === 'html' ? 'html' : 'code',
                content: body,
                language: normalizeCanvasLanguageTag(rawLanguage)
            };
        }
    }

    return best;
}

export async function maybeRenderAssistantCanvas(runId: string, content: string, isCurrentTab: boolean) {
    if (!runId || !isCurrentTab) return;
    if (renderedCanvasRuns.has(runId)) return;
    const payload = extractCanvasPayloadFromMessage(content);
    if (!payload?.content) return;

    trackCanvasRenderRun(runId);
    try {
        const canvasApi: any = await import('./canvas.js');
        if (payload.type === 'code') {
            await canvasApi.pushToCanvas(payload.content, {
                type: 'code',
                language: payload.language || 'text'
            });
        } else {
            await canvasApi.pushToCanvas(payload.content, { type: 'html' });
        }
    } catch (err) {
        console.warn('[Chat] Auto-canvas push failed:', err?.message || err);
    }
}




