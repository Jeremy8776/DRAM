/**
 * Gateway Settings Tab (OpenClaw Management)
 */
import { renderActionButton, renderSection } from '../../../modules/ui-components.js';

export function renderGatewayTab() {
    const handshakeContent = `
        ${renderActionButton({
        id: 'btn-rotate-token',
        label: 'New Token',
        description: 'Replaces the token between DRAM and the engine with a new one.',
        actionLabel: 'Rotate Token'
    })}
        <div class="settings-control">
            <div class="control-label">
                <span class="label-text">Saved keys</span>
                <span class="label-description">Deletes the model keys in Settings and the token of the engine.</span>
            </div>
            <div class="key-actions">
                <button class="tactile-btn sm secondary" id="btn-clear-creds">Delete...</button>
            </div>
        </div>
    `;

    const openclawContent = `
        <div class="settings-control">
            <div class="control-label">
                <span class="label-text">OpenClaw Version</span>
                <span class="label-description" id="openclaw-version-display">Detecting...</span>
            </div>
            <div class="key-actions">
                <select id="openclaw-version-select" class="mono-input sm" style="min-width: 150px;">
                    <option value="latest">latest</option>
                </select>
                <button class="tactile-btn sm secondary" id="btn-install-openclaw">Install/Update</button>
            </div>
        </div>
        <div class="settings-control">
            <div class="control-label">
                <span class="label-text">Configuration Backup</span>
                <span class="label-description">Create or restore OpenClaw config backups.</span>
            </div>
            <div class="key-actions">
                <button class="tactile-btn sm secondary" id="btn-create-backup">Create Backup</button>
                <button class="tactile-btn sm secondary" id="btn-restore-backup">Restore...</button>
            </div>
        </div>
        <div id="backups-list" class="backups-list" style="margin-top: 12px; font-size: calc(12px * var(--text-scale)); color: var(--text-tertiary);">
            <!-- Backups will be listed here -->
        </div>
    `;

    return `
        <div id="tab-gateway" class="settings-tab-content hidden">
            ${renderSection({
        title: 'Connection',
        subtitle: 'How DRAM and the engine recognise each other.',
        content: handshakeContent
    })}
            ${renderSection({
        title: 'OpenClaw Engine',
        subtitle: 'Manage the OpenClaw AI gateway installation.',
        content: openclawContent
    })}
        </div>
    `;
}




