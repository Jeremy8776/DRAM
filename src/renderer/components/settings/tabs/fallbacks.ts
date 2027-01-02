/**
 * Fallback Settings Tab
 * Enhanced with organized model list matching main model selector
 */
import { renderSection, renderEmptyState } from '../../../modules/ui-components.js';
import { escapeHtml, renderModelOptions } from '../utils.js';

function getFallbackModelLabel(modelId) {
    const value = String(modelId || '').trim();
    if (!value) return 'unknown';
    if (!value.includes('/')) return value;
    const parts = value.split('/');
    return parts[1] || value;
}

/**
 * Render fallback chain editor with organized model options
 */
export function renderFallbacksList(models) {
    // Generate grouped model options matching the main model selector
    const modelOptionsHtml = renderModelOptions(models);

    const addFallbackContent = `
        <div class="fallback-add-control">
            <div class="settings-control">
                <div class="control-label">
                    <span class="label-text">Add Fallback Model</span>
                    <span class="label-description">Select a backup model to add to the failover chain.</span>
                </div>
                <div class="select-wrapper">
                    <select id="fallback-model-select">
                        <option value="">Select a model...</option>
                        ${modelOptionsHtml}
                    </select>
                </div>
            </div>
            <div class="control-action" style="margin-top: 12px;">
                <button class="tactile-btn primary w-full" id="btn-add-fallback">+ Add to Chain</button>
            </div>
            <div id="fallback-add-status" class="setting-status-indicator" style="margin-top: 8px;"></div>
        </div>
    `;

    return `
        <div class="fallback-status" id="fallback-status" style="margin: 16px 0 12px; font-size: calc(11px * var(--text-scale)); color: var(--text-tertiary);">
            Loading fallback configuration...
        </div>
        
        <div class="fallback-list-container">
            <div class="fallback-list" id="fallback-list">
                ${renderEmptyState({
        id: 'fallback-empty',
        icon: 'FB',
        title: 'No fallbacks configured',
        description: 'Add backup models to ensure resilience when primary fails.'
    })}
            </div>
        </div>

        ${renderSection({
        title: 'Resilience Uplink',
        subtitle: 'Expand the failover chain.',
        content: addFallbackContent,
        className: 'add-fallback-section',
        infoTooltip: 'When your primary model hits rate limits or fails, DRAM automatically switches to the first available fallback. The fallback chain is tried in order until a successful response is received.'
    })}
    `;
}

/**
 * Render fallbacks tab
 */
export function renderFallbacksTab(models) {
    return `
        <div id="tab-fallbacks" class="settings-tab-content hidden">
            ${renderSection({
        title: 'Fallback Matrix',
        subtitle: 'Configure a chain of fallback engines for autonomous failover.',
        content: renderFallbacksList(models)
    })}
        </div>
    `;
}

/**
 * Update fallback status display
 */
export function updateFallbackStatus(primaryModel, fallbackCount) {
    const statusEl = document.getElementById('fallback-status');
    if (!statusEl) return;

    if (fallbackCount === 0) {
        statusEl.innerHTML = '<span style="color: var(--warning);">[!]</span> No fallbacks - single point of failure';
    } else {
        statusEl.innerHTML = `<span style="color: var(--success);">[?]</span> ${fallbackCount} fallback(s) configured for ${escapeHtml(getFallbackModelLabel(primaryModel))}`;
    }
}

/**
 * Show add fallback status
 */
export function showFallbackStatus(message, type = 'success') {
    const el = document.getElementById('fallback-add-status');
    if (!el) return;

    el.textContent = message;
    el.className = `setting-status-indicator ${type}`;
    el.style.opacity = '1';

    setTimeout(() => {
        el.style.opacity = '0';
    }, 3000);
}

/**
 * Add a fallback row to the list
 */
export function addFallbackRow(modelId, index) {
    const list = document.getElementById('fallback-list');
    if (!list) return;

    // Remove empty state if present
    const emptyState = list.querySelector('.empty-state');
    if (emptyState) emptyState.remove();

    const row = document.createElement('div');
    row.className = 'fallback-row premium-card';
    row.dataset.modelId = modelId;
    row.dataset.index = index;

    row.innerHTML = `
        <div class="fallback-number">${index + 1}</div>
        <div class="fallback-model" title="${escapeHtml(modelId)}">${escapeHtml(getFallbackModelLabel(modelId))}</div>
        <button class="fallback-btn remove" title="Remove fallback">×</button>
    `;

    list.appendChild(row);

    // Update status
    const primaryModel = document.getElementById('setting-model')?.value || 'primary';
    updateFallbackStatus(primaryModel, list.querySelectorAll('.fallback-row').length);

    // Show confirmation
    showFallbackStatus(`Added ${getFallbackModelLabel(modelId)} to fallback chain`, 'success');
}

/**
 * Remove a fallback row
 */
export function removeFallbackRow(row) {
    const list = document.getElementById('fallback-list');
    if (!list) return;

    const modelId = row.dataset.modelId;
    row.remove();

    // Renumber remaining rows
    const rows = list.querySelectorAll('.fallback-row');
    rows.forEach((r, i) => {
        const num = r.querySelector('.fallback-number');
        if (num) num.textContent = String(i + 1);
        r.dataset.index = String(i);
    });

    // Show empty state if no rows left
    if (rows.length === 0) {
        list.innerHTML = renderEmptyState({
            id: 'fallback-empty',
            icon: 'FB',
            title: 'No fallbacks configured',
            description: 'Add backup models to ensure resilience when primary fails.'
        });
    }

    // Update status
    const primaryModel = document.getElementById('setting-model')?.value || 'primary';
    updateFallbackStatus(primaryModel, rows.length);

    // Show confirmation
    if (modelId) {
        showFallbackStatus(`Removed ${getFallbackModelLabel(modelId)} from fallback chain`, 'info');
    }
}






