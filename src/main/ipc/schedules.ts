/**
 * DRAM IPC - Scheduled Tasks
 * Shows the schedule that the current agent keeps itself, and turns its tasks on and off. DRAM has no schedule
 * of its own.
 *
 * Invariant: the answer always says whether the list is complete ('ok'), the agent does not share a schedule
 * ('unsupported'), or the list could not be read ('failed'). An empty list must never stand for the last two.
 */
import type { ScheduledTask, ScheduleReport } from '../../shared/types/schedule.js';
import { validateString } from '../ipc-validation.js';

type InternalRequest = (method: string, params?: any, timeout?: number, options?: any) => Promise<any>;

const readTask = (job: any): ScheduledTask => ({
    id: String(job.id || job.jobId || 'unknown'),
    name: String(job.name || job.jobName || job.id || 'Unknown'),
    schedule: job.schedule || job.cron || '',
    enabled: job.enabled !== false,
    lastRun: job.lastRun || job.lastRunAt || job.state?.lastRunAtMs || null,
    nextRun: job.nextRun || job.nextRunAt || job.state?.nextRunAtMs || null
});

export function registerScheduleHandlers(ipc, internalRequest: InternalRequest, agentName: () => string | null) {
    ipc.handle('util:getCronJobs', async (): Promise<ScheduleReport> => {
        const agent = agentName();
        // Not shared with an earlier request: the user may have changed the agent since.
        const result = await internalRequest('cron.list', { includeDisabled: true }, undefined, { dedupe: false });
        if (result?.ok) {
            const jobs = result.data?.jobs || result.data?.cronJobs || result.data;
            if (Array.isArray(jobs)) return { status: 'ok', agent, jobs: jobs.map(readTask) };
            return { status: 'failed', agent, jobs: [], error: 'The agent sent a list that DRAM cannot read.' };
        }
        if (result?.error?.code === 'UNSUPPORTED') return { status: 'unsupported', agent, jobs: [] };
        return { status: 'failed', agent, jobs: [], error: result?.error?.message || 'The agent gave no reason.' };
    });

    ipc.handle('util:toggleCronJob', async (_event, jobId, enabled) => {
        validateString(jobId, 100);
        const result = await internalRequest('cron.update', { id: jobId, patch: { enabled: enabled === true } }, undefined, { dedupe: false });
        if (!result?.ok) throw new Error(result?.error?.message || 'The agent did not change the task.');
        return true;
    });
}
