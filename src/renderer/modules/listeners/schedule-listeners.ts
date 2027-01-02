/**
 * DRAM Listeners - Scheduled Tasks
 * Reads the agent's schedule when the page opens or the agent changes, and turns tasks on and off.
 */
import { renderCronList } from '../../components/settings/tabs/cron.js';
import { showToast } from '../../components/dialog.js';
import { humanizeError } from '../errors.js';

let lastRead = 0;

/** Only the newest answer is shown, so a slow agent cannot overwrite the one chosen after it. */
export async function refreshSchedule(): Promise<void> {
    const content = document.getElementById('cron-content');
    if (!content) return;
    const read = ++lastRead;
    content.innerHTML = renderCronList();
    const report = await window.dram.util.getCronJobs()
        .catch((err) => ({ status: 'failed' as const, agent: null, jobs: [], error: humanizeError(err) }));
    if (read === lastRead) content.innerHTML = renderCronList(report);
}

async function toggleTask(toggle: HTMLInputElement): Promise<void> {
    const { jobId } = toggle.dataset;
    const name = toggle.closest('.cron-item')?.querySelector('.cron-name')?.textContent || jobId;
    const enabled = toggle.checked;
    toggle.disabled = true;
    try {
        await window.dram.util.toggleCronJob(jobId, enabled);
        showToast({ message: `"${name}" is ${enabled ? 'on' : 'off'}`, type: 'success' });
    } catch (err) {
        console.error('Scheduled task toggle error:', err);
        toggle.checked = !enabled;
        showToast({ message: humanizeError(err), type: 'error' });
    } finally {
        toggle.disabled = false;
    }
}

export function setupScheduleListeners(on): void {
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'cron') void refreshSchedule(); });
    on(document, 'change', (event) => { if (event.target.classList.contains('cron-toggle')) void toggleTask(event.target); });
    window.dram.gateway.onEngineChanged(() => {
        if (document.getElementById('tab-cron')?.classList.contains('hidden') === false) void refreshSchedule();
    });
}
