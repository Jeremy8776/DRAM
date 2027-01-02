/** Settings pages that are about an engine: they show only for an engine that has them. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { OpenClawBackend } = await import('../runtime/main/engine/backends/openclaw-backend.js');
const { capabilitiesOf } = await import('../runtime/main/engine/backends/backend-registry.js');
const { renderSettingsPage } = await import('../runtime/renderer/components/settings.js');
const { setEngines } = await import('../runtime/renderer/modules/chat-engines.js');
const { hasPage, pagesNote, setupEnginePages } = await import('../runtime/renderer/modules/engine-pages.js');

const { pages } = capabilitiesOf(new OpenClawBackend({}, () => { }));
const named = (html) => [...new Set([...html.matchAll(/data-engine-page="([^"]+)"/g)].flatMap(([, names]) => names.split(' ')))];

test('the pages in Settings and the pages of an engine have the same names', () => {
    assert.deepEqual(named(renderSettingsPage()).sort(), [...pages].sort());
    assert.deepEqual(capabilitiesOf({ id: 'x', name: 'X' }).pages, []);
});

test('a page shows for an engine that has it, and while the engine is not known', () => {
    assert.deepEqual([hasPage({ pages: ['cron'] }, 'cron'), hasPage({ pages: ['cron'] }, 'skills'), hasPage({ pages: ['cron'] }, 'skills cron'), hasPage(undefined, 'cron')], [true, false, true, true]);
    assert.equal(pagesNote({ name: 'A', pages: ['cron'] }, ['cron']), '');
    assert.match(pagesNote({ name: 'A', pages: [] }, ['cron']), /new chats use A,/);
    assert.equal(pagesNote(undefined, ['cron']), '');
});

test('the menu follows the engine for new chats, and leaves a page that disappears', () => {
    const item = (enginePage, isActive = false) => ({ dataset: { enginePage }, isActive, hidden: false });
    const items = [item('cron', true), item('skills integrations'), item('model')];
    const note = {};
    let clicks = 0;
    const root = {
        querySelectorAll: () => items,
        querySelector: (selector) => (selector.includes('[hidden]') ? items.find(({ isActive, hidden }) => isActive && hidden) ?? null : { click: () => { clicks++; items[0].isActive = false; } })
    };
    const name = {};
    Object.assign(document, { querySelector: () => root, getElementById: (id) => ({ 'engine-pages-note': note, 'gateway-name': name })[id] ?? null });
    const handlers = {};
    const shown = () => items.map(({ hidden }) => !hidden);

    setupEnginePages((_target, event, handler) => { handlers[event] = handler; });
    assert.deepEqual([shown(), name.textContent], [[true, true, true], 'Agent'], 'nothing is known yet');

    const engines = [{ id: 'all', name: 'All', pages }, { id: 'none', name: 'None', pages: [] }];
    setEngines(engines, 'all');
    handlers['dram:chat:changed']();
    assert.deepEqual([shown(), note.textContent, clicks, name.textContent], [[true, true, true], '', 0, 'All']);
    setEngines(engines, 'none');
    handlers['dram:chat:changed']();
    handlers['dram:chat:changed']();
    assert.deepEqual([shown(), clicks], [[false, false, false], 1]);
    assert.match(note.textContent, /None/);
    setEngines(engines, null);
    handlers['dram:chat:changed']();
    assert.deepEqual(shown(), [false, false, false], 'no agent is chosen, so nobody answers them');
    assert.match(note.textContent, /until you choose an agent/);
});
