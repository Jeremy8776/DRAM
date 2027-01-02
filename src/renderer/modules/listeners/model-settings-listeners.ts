/**
 * DRAM Listeners - Model settings
 * Cloud and local model choice, primary mode, temperature and reasoning depth
 */
import { state } from '../state.js';
import { elements } from '../elements.js';
import { refreshModelsUI } from '../settings.js';
import { refreshMainDisplay } from '../rate-limits.js';
import { showToast } from '../../components/dialog.js';
import { syncInternetAccessModeControl } from './connection-settings-listeners.js';

function applyPrimaryModelState(modelId: string, modelName: string) {
    const id = String(modelId || '').trim();
    if (!id) return;
    const name = String(modelName || id).trim() || id;

    state.modelRoutingMode = 'auto';
    state.manualModelId = null;
    state.models.primary.id = id;
    state.models.primary.name = name;
    state.currentActiveModelId = id;
    state.model = id;
    if (elements.currentModel) elements.currentModel.textContent = name;
    refreshMainDisplay();

    void import('../model-capabilities.js').then((m) => {
        m.invalidateModelCapabilityCache?.();
        m.refreshAttachButtonCapabilityHint?.(true);
    });
}

async function syncPrimaryModelToGateway() {
    const primaryModeLocal = Boolean((document.getElementById('setting-primary-mode-local') as HTMLInputElement | null)?.checked);
    const cloudSelect = document.getElementById('setting-model') as HTMLSelectElement | null;
    const localSelect = document.getElementById('setting-model-local') as HTMLSelectElement | null;

    const cloudModelId = String(cloudSelect?.value || '').trim();
    const localModelId = String(localSelect?.value || '').trim();
    const nextPrimaryModel = primaryModeLocal ? localModelId : cloudModelId;
    if (!nextPrimaryModel) return;

    const patch: any = {
        agents: { defaults: { model: { primary: nextPrimaryModel } } }
    };
    if (primaryModeLocal) {
        // Prevent local mode from silently falling back to cloud providers.
        patch.agents.defaults.model.fallbacks = [];
    }

    try {
        await window.dram.gateway.patchConfig(patch);
        return true;
    } catch (err) {
        console.warn('Failed to sync primary model to gateway:', err);
        return false;
    }
}

export function setupModelSettingsListeners(on) {
    on(elements.settingModel, 'change', async (e) => {
        const modelId = e.target.value;
        const modelName = e.target.options[e.target.selectedIndex].text;
        await window.dram.storage.set('settings.model', modelId);
        const synced = await syncPrimaryModelToGateway();
        if (!synced) {
            showToast({ message: 'Cloud model saved, but gateway sync failed', type: 'warning' });
            return;
        }

        const isLocalPrimary = document.getElementById('setting-primary-mode-local')?.checked || false;
        if (!isLocalPrimary) {
            applyPrimaryModelState(modelId, modelName);
        }
        const { updateThinkingPreview } = await import('../../components/settings/tabs/model.js');
        updateThinkingPreview(modelId);
        showToast({ message: `Cloud model updated to ${modelName}`, type: 'success' });

        const { showModelStatus } = await import('../../components/settings/tabs/model.js');
        showModelStatus(`Cloud model updated to ${modelName}`, 'success');
    });

    // Primary Mode & Local Model listeners
    document.addEventListener('change', async (e) => {
        if (e.target.id === 'setting-primary-mode-local') {
            const enabled = e.target.checked;
            await window.dram.storage.set('settings.primaryModeLocal', enabled);
            if (enabled) {
                await refreshModelsUI({ force: true });
            }

            const { updatePrimaryModeUI } = await import('../../components/settings/tabs/model.js');
            updatePrimaryModeUI();

            // Refresh footer model display
            const targetSelect = enabled ? document.getElementById('setting-model-local') : document.getElementById('setting-model');
            if (targetSelect && targetSelect.options[targetSelect.selectedIndex]) {
                const modelId = targetSelect.value;
                const modelName = targetSelect.options[targetSelect.selectedIndex].text;
                applyPrimaryModelState(modelId, modelName);
                const { updateThinkingPreview } = await import('../../components/settings/tabs/model.js');
                updateThinkingPreview(modelId);
            }
            const synced = await syncPrimaryModelToGateway();
            if (!synced) {
                showToast({ message: 'Primary mode saved, but gateway sync failed', type: 'warning' });
                return;
            }
            await syncInternetAccessModeControl();

            showToast({ message: `Primary mode: ${enabled ? 'Local' : 'Cloud'}`, type: 'info' });
        }

        if (e.target.id === 'setting-model-local') {
            const modelId = e.target.value;
            const modelName = e.target.options[e.target.selectedIndex].text;
            await window.dram.storage.set('settings.modelLocal', modelId);
            const synced = await syncPrimaryModelToGateway();
            if (!synced) {
                showToast({ message: 'Local model saved, but gateway sync failed', type: 'warning' });
                return;
            }

            const isLocalPrimary = document.getElementById('setting-primary-mode-local')?.checked || false;
            if (isLocalPrimary) {
                applyPrimaryModelState(modelId, modelName);
            }
            const { updateThinkingPreview } = await import('../../components/settings/tabs/model.js');
            updateThinkingPreview(modelId);
            showToast({ message: `Local model updated to ${modelName}`, type: 'success' });
        }
    });

    on(elements.settingTemp, 'input', async (e) => {
        const value = e.target.value;
        const display = document.getElementById('setting-temp-value');
        if (display) display.textContent = value;
    });

    on(elements.settingTemp, 'change', async (e) => {
        const value = e.target.value;
        await window.dram.storage.set('settings.temperature', value);
        showToast({ message: `Temperature set to ${value}`, type: 'info' });
    });

    on(elements.settingThink, 'change', async (e) => {
        const rawValue = String(e.target.value || '').trim().toLowerCase();
        const value = rawValue === 'high' || rawValue === '3' ? 'high'
            : rawValue === 'low' || rawValue === '1' ? 'low'
                : 'medium';
        await window.dram.storage.set('settings.thinkLevel', value);

        const { updateThinkingPreview } = await import('../../components/settings/tabs/model.js');
        updateThinkingPreview(state.currentActiveModelId);

        const levelNames = { low: 'Low', medium: 'Medium', high: 'High' };
        showToast({ message: `Reasoning depth: ${levelNames[value] || value}`, type: 'info' });
    });
}
