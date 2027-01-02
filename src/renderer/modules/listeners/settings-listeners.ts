/**
 * DRAM Listeners - Settings
 * Main settings module - imports specialized handlers from sub-modules
 */
import { announceActivity } from '../chat-activity.js';
import { plainError } from '../agent-text.js';
import { elements } from '../elements.js';
import { loadFallbacksIntoUI, syncSettingsPageUI, refreshModelsUI } from '../settings.js';
import { addSystemMessage } from '../utils.js';
import { showConfirmDialog, showToast } from '../../components/dialog.js';
import { setupChatImages } from '../../components/settings/chat-images.js';
import { setupCopies } from '../../components/settings/copies.js';
import { setupModelServers } from '../../components/settings/model-servers.js';
import { setupKeys } from '../../components/settings/keys.js';
import { setupLayout } from '../../components/settings/layout.js';
import { setupOwnCommands } from '../../components/settings/own-commands.js';
import { setupPanels } from '../../components/settings/panels.js';
import { setupShortcuts } from '../../components/settings/shortcuts.js';
import { setupMemory } from '../../components/settings/brain-memory.js';
import { setupThemes } from '../../components/settings/themes.js';
import { setupRules } from '../../components/settings/rules.js';
import { setupSkills } from '../../components/settings/skills.js';
import { setupToolServers } from '../../components/settings/tool-servers.js';
import { setupWorktrees } from '../../components/settings/worktrees.js';
import { setupEnginePages } from '../engine-pages.js';

// Import specialized listener modules
import { setupVoiceSettingsListeners, populateAudioDevices } from './voice-settings-listeners.js';
import { setupApiKeyListeners, setupTokenRotationListener, setupGatewayUrlListener, setupClearCredsListener, setupOllamaTestListener } from './api-key-listeners.js';
import { setupSkillListeners } from './skill-listeners.js';
import { refreshConnectionsTab, setupConnectionSettingsListeners } from './connection-settings-listeners.js';
import { setupModelSettingsListeners } from './model-settings-listeners.js';

const normalizeHealthChecks = (health) => {
    if (!health) return [];
    if (Array.isArray(health)) return health;
    if (typeof health !== 'object') return [];

    const checks = [];
    if (health.status) {
        checks.push({
            name: 'System',
            status: health.status,
            message: health.uptime ? `Uptime ${Math.round(health.uptime)}s` : 'System status'
        });
    }

    const components = health.components || {};
    if (components.engine) {
        checks.push({
            name: 'Engine',
            status: components.engine,
            message: 'Core runtime'
        });
    }
    if (components.memory) {
        const memoryDetail = health.memory
            ? `RSS ${health.memory.rss || 'n/a'} - Heap ${health.memory.heapUsed || 'n/a'}`
            : 'Memory usage';
        checks.push({
            name: 'Memory',
            status: components.memory,
            message: memoryDetail
        });
    }

    return checks;
};

/** Its id is from a page that is gone. The user's layout and shortcuts know it by that name. */
const BRAIN_BUTTON = 'btn-show-memory';

const settingsTab = (tab: string) => document.querySelector<HTMLElement>(`.dashboard-nav-item[data-tab="${tab}"]`);
const isBrainOpen = () => settingsTab('tab-brain')?.classList.contains('active') === true;

export function setupSettingsListeners(on) {
    const navItems: HTMLElement[] = Array.from((elements.toolNavItems || []) as HTMLElement[]);
    if (elements.btnSettings && !navItems.includes(elements.btnSettings)) {
        navItems.push(elements.btnSettings);
    }

    const setActiveNav = (activeId) => {
        navItems.forEach(b => b.classList.remove('active'));
        const activeBtn = navItems.find(b => b.id === activeId);
        if (activeBtn) activeBtn.classList.add('active');
    };

    const hideAllViews = () => {
        if (elements.viewChatContainer) elements.viewChatContainer.classList.remove('active');
        if (elements.viewSettings) elements.viewSettings.classList.remove('active');
        const usageView = document.getElementById('usage-view');
        if (usageView) usageView.classList.remove('active');
    };

    navItems.forEach((btn) => {
        on(btn, 'click', async () => {
            const id = btn.id;

            setActiveNav(id);
            hideAllViews();

            if (id === 'btn-show-chat') {
                if (elements.viewChatContainer) elements.viewChatContainer.classList.add('active');
                if (elements.inputZone) elements.inputZone.classList.remove('hidden');
                if (elements.chatCanvasContainer) elements.chatCanvasContainer.classList.remove('hidden');
                // The user looks at the chat again.
                announceActivity();

                import('../voice-mode.js').then(m => {
                    if (m.isVoiceActive) m.restoreVoiceMode?.();
                });
            } else if (id === 'btn-show-usage') {
                const usageView = document.getElementById('usage-view');
                if (usageView) usageView.classList.add('active');
                if (elements.inputZone) elements.inputZone.classList.add('hidden');
                if (elements.chatCanvasContainer) elements.chatCanvasContainer.classList.add('hidden');

                import('../voice-mode.js').then(m => {
                    if (m.isVoiceActive) m.minimizeVoiceMode?.();
                });
                import('../usage-data.js').then(m => m.startUsageRefresh());
            } else if (id === 'btn-show-settings' || id === BRAIN_BUTTON) {
                // The two buttons lead to one window, each to a page of its own.
                if (id === BRAIN_BUTTON) settingsTab('tab-brain')?.click();
                else if (isBrainOpen()) settingsTab('tab-workspace')?.click();
                if (elements.viewSettings) elements.viewSettings.classList.add('active');
                if (elements.inputZone) elements.inputZone.classList.add('hidden');
                if (elements.chatCanvasContainer) elements.chatCanvasContainer.classList.add('hidden');

                await syncSettingsPageUI();
                import('../voice-mode.js').then(m => {
                    if (m.isVoiceActive) m.minimizeVoiceMode?.();
                });
            } else if (id === 'btn-show-canvas') {
                import('../canvas.js').then(m => m.toggleCanvas());
            }
        });
    });

    on(elements.btnCloseSettings, 'click', () => {
        const chatBtn = document.getElementById('btn-show-chat');
        if (chatBtn) chatBtn.click();
    });

    elements.navItems?.forEach(item => {
        on(item, 'click', async () => {
            const tabId = item.getAttribute('data-tab');
            elements.navItems.forEach(i => i.classList.remove('active'));
            elements.tabContents.forEach(t => t.classList.add('hidden'));
            item.classList.add('active');
            const target = document.getElementById(tabId);
            if (target) target.classList.remove('hidden');
            if (elements.dashboardTitle) elements.dashboardTitle.textContent = item.textContent;
            if (elements.viewSettings?.classList.contains('active')) setActiveNav(isBrainOpen() ? BRAIN_BUTTON : 'btn-show-settings');

            if (tabId === 'tab-fallbacks') {
                await refreshModelsUI({ force: true });
                await loadFallbacksIntoUI();
            }

            if (tabId === 'tab-model') {
                await refreshModelsUI({ force: true });
            }

            if (tabId === 'tab-hardware' || tabId === 'tab-voice') {
                await populateAudioDevices();
            }

            if (tabId === 'tab-connections') {
                await refreshConnectionsTab();
            }

            if (tabId === 'tab-logs') {
                const btnStartLogs = document.getElementById('btn-start-logs');
                if (btnStartLogs && !btnStartLogs.disabled) btnStartLogs.click();
            }

            // Dispatch tab change event for dynamic content loading
            document.dispatchEvent(new CustomEvent('settingsTabChanged', { detail: { tab: tabId.replace('tab-', '') } }));

            if (tabId === 'tab-memory') {
                try {
                    const status = await window.dram.util.getMemoryStatus();
                    const { updateMemoryStatus } = await import('../../components/settings/tabs/memory.js');
                    updateMemoryStatus(status || {});
                } catch (err) {
                    console.warn('Failed to refresh memory status:', err);
                }
            }

            if (tabId === 'tab-health') {
                try {
                    const health = await window.dram.util.getHealth();
                    const checks = normalizeHealthChecks(health);
                    const { renderHealthDiagnostics } = await import('../../components/settings/tabs/health.js');
                    const container = document.getElementById('health-diagnostics-container');
                    if (container) container.innerHTML = renderHealthDiagnostics(checks);
                } catch (err) {
                    console.warn('Failed to refresh health diagnostics:', err);
                }
            }
        });
    });

    document.addEventListener('change', async (e) => {
        if (e.target.id === 'setting-audio-input') {
            await window.dram.storage.set('settings.audioInputDeviceId', e.target.value);
            showToast({ message: 'Input device updated', type: 'info' });
        }
    });

    on(elements.settingWorkspacePath, 'change', async (e) => {
        const nextPath = e.target.value.trim();
        await window.dram.storage.set('settings.workspacePath', nextPath);
    });

    on(elements.btnBrowseWorkspace, 'click', async () => {
        const result = await window.dram.dialog.showOpenDialog({ properties: ['openDirectory'] });
        if (!result.canceled && result.filePaths.length > 0) {
            if (elements.settingWorkspacePath) elements.settingWorkspacePath.value = result.filePaths[0];
            await window.dram.storage.set('settings.workspacePath', result.filePaths[0]);
        }
    });

    on(document.getElementById('btn-open-workspace'), 'click', () => {
        window.dram.fs.openWorkspace().catch((err) => showToast({ message: plainError(err), type: 'error' }));
    });

    on(elements.settingSessionKey, 'change', async (e) => {
        await window.dram.storage.set('settings.sessionKey', e.target.value.trim());
    });

    // API Vault persistence
    document.addEventListener('change', async (e) => {
        if (e.target.id === 'setting-ollama-host') {
            const host = e.target.value.trim();
            await window.dram.storage.set('settings.ollamaHost', host);
        }
    });

    on(elements.settingAutoConnect, 'change', async (e) => {
        await window.dram.storage.set('settings.autoConnect', e.target.checked);
    });

    on(elements.settingTray, 'change', async (e) => {
        await window.dram.storage.set('settings.minimizeToTray', e.target.checked);
    });

    on(document.getElementById('setting-chat-sound'), 'change', async (e) => {
        await window.dram.storage.set('interface.chatSound', e.target.value);
    });

    setupEnginePages(on);
    setupCopies(on);
    setupModelServers(on);
    setupThemes(on);
    setupLayout(on);
    setupShortcuts(on);
    setupOwnCommands(on);
    setupPanels(on);
    setupRules(on);
    setupSkills(on);
    setupMemory(on);
    setupToolServers(on);
    setupKeys(on);
    setupWorktrees(on);
    setupChatImages(on);

    on(elements.settingAdvancedMode, 'change', async (e) => {
        const enabled = e.target.checked;
        await window.dram.storage.set('settings.advancedMode', enabled);
        const { updateAdvancedModeUI } = await import('../settings.js');
        updateAdvancedModeUI(enabled);
    });

    on(elements.btnClearAll, 'click', async () => {
        const confirmed = await showConfirmDialog({
            type: 'danger',
            title: 'FACTORY RESET',
            message: 'This will destroy ALL local configuration, API keys, and onboarding status.',
            detail: 'This action cannot be undone. Your neural vault and all cached data will be permanently erased.',
            confirmText: 'Wipe All Data',
            cancelText: 'Cancel'
        });

        if (confirmed) {
            showToast({ message: 'Initiating system wipe...', type: 'warning' });
            addSystemMessage(elements, 'INITIATING DEEP WIPE...');
            await window.dram.storage.wipe();
            showToast({ message: 'System wipe complete. Reloading...', type: 'success', duration: 2000 });
            addSystemMessage(elements, 'SYSTEM WIPE COMPLETE... REBOOTING');
            setTimeout(() => location.reload(), 1500);
        }
    });

    // Connections, messaging safety and models
    setupConnectionSettingsListeners();
    setupModelSettingsListeners(on);

    // API Keys & Gateway
    setupApiKeyListeners();
    setupGatewayUrlListener(on);
    setupTokenRotationListener(on);
    setupClearCredsListener(on);
    setupOllamaTestListener();

    // Voice & Audio Settings
    setupVoiceSettingsListeners(on);

    // Skill/Plugin Management
    setupSkillListeners();
}
