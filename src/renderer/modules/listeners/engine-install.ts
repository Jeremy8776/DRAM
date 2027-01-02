/** Settings > Engine: installs the engine for new chats, and makes and restores copies of its config. */
import { showConfirmDialog, showToast } from '../../components/dialog.js';

export function setupEngineInstallListeners() {
    // Install or update
    document.addEventListener('click', async (e) => {
        if (e.target.id === 'btn-install-engine') {
            const select = document.getElementById('engine-version-select');
            const version = select ? select.value : 'latest';
            const originalText = e.target.textContent;

            // Show loading state
            e.target.disabled = true;
            e.target.innerHTML = '<span class="btn-spinner"></span> Installing...';

            // Update status display
            const statusDisplay = document.getElementById('engine-version-display');
            const originalStatus = statusDisplay ? statusDisplay.textContent : '';
            if (statusDisplay) {
                statusDisplay.innerHTML = '<span class="status-spinner"></span> Installing...';
            }

            try {
                const result = await window.dram.app.installEngine(version);
                if (result.success) {
                    showToast({ message: 'Installed', type: 'success' });
                    // Refresh version display
                    await refreshEngineVersion();
                } else {
                    showToast({ message: result.error || 'Installation failed', type: 'error' });
                    if (statusDisplay) statusDisplay.textContent = originalStatus;
                }
            } catch (err) {
                console.error('Engine install error:', err);
                showToast({ message: 'Installation failed', type: 'error' });
                if (statusDisplay) statusDisplay.textContent = originalStatus;
            } finally {
                e.target.disabled = false;
                e.target.textContent = originalText;
            }
        }
    });

    // Create backup
    document.addEventListener('click', async (e) => {
        if (e.target.id === 'btn-create-backup') {
            const originalText = e.target.textContent;
            e.target.disabled = true;
            e.target.innerHTML = '<span class="btn-spinner"></span> Creating...';

            try {
                const result = await window.dram.app.createEngineBackup();
                if (result.success) {
                    showToast({ message: 'Backup created', type: 'success' });
                    await refreshBackupsList();
                } else {
                    showToast({ message: 'Backup failed', type: 'error' });
                }
            } catch (err) {
                console.error('Backup error:', err);
                showToast({ message: 'Backup failed', type: 'error' });
            } finally {
                e.target.disabled = false;
                e.target.textContent = originalText;
            }
        }
    });

    // Restore backup
    document.addEventListener('click', async (e) => {
        if (e.target.id === 'btn-restore-backup') {
            const originalText = e.target.textContent;
            try {
                const backups = await window.dram.app.listEngineBackups();
                if (backups.length === 0) {
                    showToast({ message: 'No backups available', type: 'warning' });
                    return;
                }

                // Show backup selection dialog (simplified - just restore most recent)
                const confirmed = await showConfirmDialog({
                    type: 'warning',
                    title: 'Restore Backup',
                    message: 'Restore the config of the engine from a backup?',
                    detail: `This will overwrite your current config with the backup from ${backups[0].date}. Current settings will be lost.`
                });

                if (confirmed) {
                    e.target.disabled = true;
                    e.target.innerHTML = '<span class="btn-spinner"></span> Restoring...';

                    const result = await window.dram.app.restoreEngineBackup(backups[0].path);
                    if (result.success) {
                        showToast({ message: 'Backup restored successfully', type: 'success' });
                    } else {
                        showToast({ message: 'Restore failed', type: 'error' });
                    }
                }
            } catch (err) {
                console.error('Restore error:', err);
                showToast({ message: 'Restore failed', type: 'error' });
            } finally {
                e.target.disabled = false;
                e.target.textContent = originalText;
            }
        }
    });
}

/**
 * The name, the version and the versions to choose from
 */
async function refreshEngineVersion() {
    const display = document.getElementById('engine-version-display');
    const select = document.getElementById('engine-version-select');

    if (display) {
        try {
            const discovery = await window.dram.app.discoverEngine();
            document.getElementById('engine-install-name')!.textContent = discovery.name;
            document.getElementById('engine-open-note')!.hidden = !discovery.isOpenToNetwork;
            if (discovery.installed) {
                display.textContent = `v${discovery.version || 'unknown'} (${discovery.source})`;
            } else {
                display.textContent = 'Not installed';
            }

            // Load available versions for dropdown
            if (select) {
                const versions = await window.dram.app.getEngineVersions();
                const hasVersions = versions.length > 0;

                if (hasVersions && !select.dataset.populated) {
                    select.innerHTML = versions.map(v =>
                        `<option value="${v}">${v}</option>`
                    ).join('') + '<option value="latest">latest</option>';
                    select.dataset.populated = 'true';
                }
            }
        } catch (err) {
            console.error('Failed to refresh the engine version:', err);
            if (display) display.textContent = 'Error detecting version';
        }
    }
}

/**
 * Refresh backups list display
 */
async function refreshBackupsList() {
    const container = document.getElementById('backups-list');
    if (!container) return;

    try {
        const backups = await window.dram.app.listEngineBackups();
        if (backups.length === 0) {
            container.innerHTML = 'No backups available';
        } else {
            container.innerHTML = backups.slice(0, 5).map(b =>
                `<div class="backup-item">${b.date} - ${b.name}</div>`
            ).join('');
        }
    } catch {
        container.innerHTML = 'Failed to load backups';
    }
}

// Auto-initialize version display when settings tab is shown
document.addEventListener('settingsTabChanged', async (e) => {
    const event = e as CustomEvent<{ tab?: string }>;
    if (event.detail?.tab === 'gateway') {
        await refreshEngineVersion();
        await refreshBackupsList();
    }
});
