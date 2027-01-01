/** Scheduled Tasks in Settings: what the agent answers, and what the page then says. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { registerScheduleHandlers } = await import('../runtime/main/ipc/schedules.js');
const { renderSettingsPage } = await import('../runtime/renderer/components/settings.js');
const { renderCronList, scheduleText } = await import('../runtime/renderer/components/settings/tabs/cron.js');
const { refreshSchedule } = await import('../runtime/renderer/modules/listeners/schedule-listeners.js');

/** The handlers on an agent that gives this answer to every request. */
function onAgent(answer, agent = 'Agent A') {
    const handlers = new Map();
    const asked = [];
    registerScheduleHandlers({ handle: (channel, handler) => handlers.set(channel, handler) }, async (method, params) => {
        asked.push({ method, params });
        return answer;
    }, () => agent);
    return { asked, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) };
}

const ONE_JOB = { id: 'nightly', name: 'Nightly check', enabled: false, schedule: { kind: 'cron', expr: '0 2 * * *' }, state: { lastRunAtMs: 1000 } };

test('a page in Settings is hidden only when its line in the menu is hidden too', () => {
    const html = renderSettingsPage();
    const menu = [...html.matchAll(/class="(dashboard-nav-item[^"]*)" data-tab="([\w-]+)"/g)];
    assert.ok(menu.length > 10);
    for (const [, classes, id] of menu) {
        const page = html.match(new RegExp(`id="${id}" class="([^"]*)"`)) || html.match(new RegExp(`class="([^"]*)" id="${id}"`));
        assert.ok(page, `${id} has no page`);
        assert.equal(page[1].includes('advanced-only'), classes.includes('advanced-only'), id);
    }
});

test('an agent without a schedule is not the same as an empty one', async () => {
    const without = await onAgent({ ok: false, error: { code: 'UNSUPPORTED', message: 'Unknown method' } }).invoke('util:getCronJobs');
    assert.deepEqual(without, { status: 'unsupported', agent: 'Agent A', jobs: [] });
    assert.match(renderCronList(without), /Agent A does not share scheduled tasks with DRAM/);

    const empty = await onAgent({ ok: true, data: { jobs: [] } }).invoke('util:getCronJobs');
    assert.match(renderCronList(empty), /Agent A has no tasks on its schedule/);
});

test('a schedule that could not be read says why', async () => {
    const failed = await onAgent({ ok: false, error: { message: 'Not <ready>.' } }).invoke('util:getCronJobs');
    assert.equal(failed.status, 'failed');
    assert.match(renderCronList(failed), /Agent A said: Not &lt;ready&gt;\. Open this page again/);

    const strange = await onAgent({ ok: true, data: { jobs: 'none' } }).invoke('util:getCronJobs');
    assert.equal(strange.status, 'failed');
});

test('tasks that are off are asked for, and shown with their times', async () => {
    const agent = onAgent({ ok: true, data: { jobs: [ONE_JOB] } });
    const report = await agent.invoke('util:getCronJobs');
    assert.deepEqual(agent.asked, [{ method: 'cron.list', params: { includeDisabled: true } }]);
    assert.equal(report.jobs[0].lastRun, 1000);
    const html = renderCronList(report);
    assert.match(html, /Nightly check/);
    assert.match(html, /0 2 \* \* \*/);
    assert.match(html, /Last: /);
    assert.doesNotMatch(html, /checked|\[object/);
});

test('the older names for the fields of a task still work', async () => {
    const report = await onAgent({ ok: true, data: [{ jobId: 'a', jobName: 'A', cron: '0 2 * * *', lastRunAt: '2026-02-10T02:00:00.000Z' }] }).invoke('util:getCronJobs');
    assert.deepEqual(report.jobs, [{ id: 'a', name: 'A', schedule: '0 2 * * *', enabled: true, lastRun: '2026-02-10T02:00:00.000Z', nextRun: null }]);
});

test('times read as words', () => {
    assert.equal(scheduleText('0 2 * * *'), '0 2 * * *');
    assert.equal(scheduleText({ kind: 'cron', expr: '0 2 * * *', tz: 'Europe/London' }), '0 2 * * * (Europe/London)');
    assert.equal(scheduleText({ kind: 'every', everyMs: 3_600_000 }), 'Every hour');
    assert.equal(scheduleText({ kind: 'every', everyMs: 5_400_000 }), 'Every 90 minutes');
    assert.match(scheduleText({ kind: 'at', at: '2027-01-02T09:00:00Z' }), /^Once, .*2027/);
    assert.equal(scheduleText({ kind: 'moon' }), 'Times that DRAM cannot read');
});

test('the switch changes the task, in both directions, and never runs it', async () => {
    const agent = onAgent({ ok: true });
    await agent.invoke('util:toggleCronJob', 'nightly', true);
    await agent.invoke('util:toggleCronJob', 'nightly', false);
    assert.deepEqual(agent.asked, [true, false].map((enabled) => ({ method: 'cron.update', params: { id: 'nightly', patch: { enabled } } })));
    await assert.rejects(onAgent({ ok: false, error: { message: 'No such task' } }).invoke('util:toggleCronJob', 'x', false), /No such task/);
});

test('the answer of an agent that was left does not replace the newer one', async () => {
    const content = { innerHTML: '' };
    document.getElementById = (id) => id === 'cron-content' ? content : null;
    const answers = [];
    window.dram = { util: { getCronJobs: () => new Promise((resolve) => answers.push(resolve)) } };
    const reads = [refreshSchedule(), refreshSchedule()];
    assert.match(content.innerHTML, /Reading the schedule/);
    answers[1]({ status: 'ok', agent: 'Agent B', jobs: [] });
    answers[0]({ status: 'unsupported', agent: 'Agent A', jobs: [] });
    await Promise.all(reads);
    assert.match(content.innerHTML, /Agent B/);
});
