/**
 * Scheduled Tasks Settings Tab
 * The list is read each time the page opens (`listeners/schedule-listeners.ts`), because the agent can change
 * while DRAM runs. Every state says what is true: loading, no schedule to show, empty, or not readable.
 */
import { renderSection, renderEmptyState } from '../../../modules/ui-components.js';
import type { ScheduledTask, ScheduleReport, TaskSchedule } from '../../../../shared/types/schedule.js';
import { escapeHtml } from '../utils.js';

const UNITS: [number, string][] = [[86_400_000, 'day'], [3_600_000, 'hour'], [60_000, 'minute'], [1000, 'second']];

const dateText = (date: string | number): string => {
    const time = new Date(date);
    return Number.isNaN(time.getTime()) ? String(date) : time.toLocaleString();
};

const everyText = (ms: number): string => {
    const [size, unit] = UNITS.find(([each]) => ms >= each && ms % each === 0) || [1, 'millisecond'];
    const count = ms / size;
    return count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`;
};

export function scheduleText(schedule: TaskSchedule): string {
    if (typeof schedule === 'string') return schedule || 'No times given';
    if (schedule?.kind === 'cron') return schedule.tz ? `${schedule.expr} (${schedule.tz})` : schedule.expr;
    if (schedule?.kind === 'every') return everyText(schedule.everyMs);
    if (schedule?.kind === 'at') return `Once, ${dateText(schedule.at)}`;
    return 'Times that DRAM cannot read';
}

const nothing = (title: string, description: string) =>
    renderEmptyState({ id: 'cron-empty', icon: 'CLOCK', title, description: escapeHtml(description) });

const renderTask = (job: ScheduledTask) => `
    <div class="premium-card cron-item" data-job-id="${escapeHtml(job.id)}">
        <div class="cron-info" style="flex: 1;">
            <div class="cron-name" style="font-weight: 600; font-size: calc(13px * var(--text-scale)); color: var(--text-primary);">${escapeHtml(job.name)}</div>
            <div class="cron-meta" style="display: flex; gap: 12px; margin-top: 4px;">
                <span class="cron-schedule" style="font-family: var(--font-mono); font-size: calc(10px * var(--text-scale)); color: var(--accent); background: var(--accent-subtle); padding: 1px 6px; border-radius: calc(3px * var(--corner-scale));">${escapeHtml(scheduleText(job.schedule))}</span>
                ${job.lastRun ? `<span class="cron-last-run" style="font-size: calc(10px * var(--text-scale)); color: var(--text-tertiary);">Last: ${escapeHtml(dateText(job.lastRun))}</span>` : ''}
            </div>
        </div>
        <div class="cron-controls">
            <label class="switch">
                <input type="checkbox" class="cron-toggle" data-job-id="${escapeHtml(job.id)}" aria-label="Run ${escapeHtml(job.name)} on its schedule" ${job.enabled ? 'checked' : ''}>
                <span class="slider"></span>
            </label>
        </div>
    </div>
`;

/** Without a report, the page is still waiting for the agent. */
export function renderCronList(report: ScheduleReport | null = null): string {
    if (!report) return nothing('Reading the schedule', 'DRAM is asking the agent for its scheduled tasks.');
    const agent = report.agent || 'The selected agent';
    if (report.status === 'unsupported') {
        return nothing('No schedule to show', `${agent} does not share scheduled tasks with DRAM. If it has any, manage them in the agent itself.`);
    }
    if (report.status === 'failed') {
        return nothing('Could not read the schedule', `${agent} said: ${String(report.error).replace(/[.\s]+$/, '')}. Open this page again to retry.`);
    }
    if (report.jobs.length === 0) return nothing('No scheduled tasks', `${agent} has no tasks on its schedule.`);
    return `<div class="cron-list-container" id="cron-registry">${report.jobs.map(renderTask).join('')}</div>`;
}

export function renderCronTab(): string {
    return `
        <div id="tab-cron" class="settings-tab-content hidden">
            ${renderSection({
        title: 'Schedule',
        subtitle: 'Tasks that the agent for new chats runs at set times.',
        content: `<div id="cron-content" aria-live="polite">${renderCronList()}</div>`
    })}
        </div>
    `;
}
