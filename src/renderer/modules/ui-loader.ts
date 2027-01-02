/**
 * DRAM Desktop - UI Loader
 * Dynamically injects components into the DOM
 */
import { openFirstStart } from '../components/first-start.js';
import { renderSidebar } from '../components/sidebar.js';
import { renderSettingsPage } from '../components/settings.js';
import { renderConnectionPanel } from '../components/connection.js';
import { renderUsageView } from '../components/usage-view.js';
import { escapeHtml } from './utils.js';
import { fillSettingsLists } from './settings-lists.js';
import { getOnboardingComplete } from './onboarding-state.js';

// Progress callback for loading screen
let onProgress = null;
export function setProgressCallback(cb) {
    onProgress = cb;
}

function progress(percent, status) {
    if (onProgress) onProgress(percent, status);
}

export async function loadUiComponents() {
    const sidebarContainer = document.getElementById('sidebar-container');
    const settingsContainer = document.getElementById('settings-view');
    const connectionContainer = document.getElementById('connection-panel');

    progress(10, 'Loading sidebar...');

    // Inject sidebar immediately (no async)
    if (sidebarContainer) sidebarContainer.innerHTML = renderSidebar();

    const usageAnchor = document.getElementById('settings-view');
    if (usageAnchor && !document.getElementById('usage-view')) {
        usageAnchor.insertAdjacentHTML('afterend', renderUsageView());
    }

    progress(20, 'Loading panels...');
    if (connectionContainer) connectionContainer.innerHTML = renderConnectionPanel();

    // `null` shows as "loading". `fillSettingsLists` fills these once the page is there.
    const settingsData = { models: null, plugins: null, skills: null, channels: [], devices: [], memoryStatus: {}, healthChecks: [] };

    progress(60, 'Rendering settings...');
    if (settingsContainer) {
        try {
            settingsContainer.innerHTML = renderSettingsPage(settingsData);
        } catch (err) {
            console.error('UI: Failed to render settings page:', err);
            // Fallback to error message in settings view
            settingsContainer.innerHTML = `<div class="modal-error"><h1>Settings Error</h1><pre>${escapeHtml(err.message)}</pre></div>`;
        }
    }

    progress(80, 'Finalizing...');
    void fillSettingsLists();
    if (!await getOnboardingComplete()) void openFirstStart();

    progress(90, 'Ready');
    console.log('UI Components injected');
}






