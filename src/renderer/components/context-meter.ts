/** Shows how full the agent's context is. Hidden when the agent does not say. */
import type { SessionInfo } from '../../shared/types/session-info.js';
import { contextText, infoOf, totalText } from '../modules/session-info.js';
import { state } from '../modules/state.js';

const NEARLY_FULL = 80;
const FULL = 95;

/** Agents can report more than fits. The words keep the real number, and the ring stops at full. */
export function readMeter(context: SessionInfo['context'] | undefined) {
    if (!context) return null;
    const percent = Math.round((context.used / context.size) * 100);
    return { percent, ring: Math.min(100, percent), level: percent >= FULL ? 'full' : percent >= NEARLY_FULL ? 'high' : '' };
}

export function renderContextMeter(): void {
    const element = document.getElementById('context-meter');
    if (!element) return;
    const info = infoOf(state.currentSessionId);
    const context = info?.context;
    const meter = readMeter(context);
    element.classList.toggle('hidden', !meter);
    if (!meter || !context) return;
    element.dataset.level = meter.level;
    element.title = [contextText(context), typeof info?.totalTokens === 'number' && totalText(info.totalTokens)].filter(Boolean).join('\n');
    element.style.setProperty('--used', `${meter.ring}%`);
    element.setAttribute('aria-valuenow', String(meter.ring));
    element.setAttribute('aria-valuetext', contextText(context));
    element.querySelector('.context-meter-value')!.textContent = `${meter.percent}%`;
}
