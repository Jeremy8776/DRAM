/**
 * Engine Settings Tab: the connection, the install and the backups of the engine for new chats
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

    const installContent = `
        <p id="engine-open-note" class="section-subtitle" role="status" hidden>Other computers on your network can reach this engine, because its config says so. Set its <code>gateway.bind</code> to <code>loopback</code> to stop that.</p>
        <div class="settings-control">
            <div class="control-label">
                <span class="label-text">Version</span>
                <span class="label-description" id="engine-version-display">Detecting...</span>
            </div>
            <div class="key-actions">
                <select id="engine-version-select" class="mono-input sm" style="min-width: 150px;">
                    <option value="latest">latest</option>
                </select>
                <button class="tactile-btn sm secondary" id="btn-install-engine">Install/Update</button>
            </div>
        </div>
        <div class="settings-control">
            <div class="control-label">
                <span class="label-text">Configuration Backup</span>
                <span class="label-description">Makes a copy of the config of the engine, or puts one back.</span>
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
        title: '<span id="engine-install-name">Engine</span>',
        subtitle: 'The copy of this engine on your computer.',
        content: installContent
    })}
        </div>
    `;
}




