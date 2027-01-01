/**
 * Fills the lists of models, skills and plugins on the settings page after the window has opened.
 *
 * An engine can need 20 seconds for these lists, and no chat needs them, so nothing may wait for this.
 * Opening Settings reads the same lists again. A list that is there already is newer, and stays.
 */
import { refreshModelsUI } from './settings.js';
import { updatePluginsList } from '../components/settings/tabs/plugins.js';
import { updateSkillsList } from '../components/settings/tabs/skills.js';

async function fill(name: string, filledId: string, read: () => Promise<any>, show: (items: any[]) => unknown) {
    let items: any = [];
    try {
        items = await read();
    } catch (err) {
        console.warn(`[Settings] Could not read the ${name}:`, err?.message || err);
    }
    if (!document.getElementById(filledId)) await show(Array.isArray(items) ? items : []);
}

export async function fillSettingsLists() {
    const { util } = window.dram;
    if (!util) return;
    await Promise.all([
        refreshModelsUI(),
        fill('skills', 'skill-registry', () => util.getSkills(), updateSkillsList),
        fill('plugins', 'plugin-registry', () => util.getPlugins(), updatePluginsList)
    ]);
}
