/**
 * Hardware / Desktop Settings Tab
 */
import { renderSwitch, renderSection, renderSelect } from '../../../modules/ui-components.js';
import { renderLayout } from '../layout.js';
import { renderThemes } from '../themes.js';

export function renderHardwareTab() {
    const uxContent = `
        ${renderSwitch({
        id: 'setting-advanced-mode',
        label: 'Advanced Mode',
        description: 'Disclose technical configurations and engine internals.'
    })}
        ${renderSwitch({
        id: 'setting-autoconnect',
        label: 'Connect at Start',
        description: 'Connect to the agent of the open chat when DRAM starts.'
    })}
        ${renderSwitch({
        id: 'setting-tray',
        label: 'System Tray Presence',
        description: 'Minimize application to notification area on close.'
    })}
        ${renderSelect({
        id: 'setting-chat-sound',
        label: 'Sound for Chats',
        description: 'Play the Windows notification sound when a chat that you are not looking at has news.',
        value: 'silent',
        options: [
            { value: 'silent', text: 'Never' },
            { value: 'questions', text: 'Only when a chat asks something' },
            { value: 'all', text: 'When a chat asks, fails or finishes' }
        ]
    })}
    `;

    return `
        <div id="tab-hardware" class="settings-tab-content hidden">
            ${renderThemes()}
            ${renderLayout()}
            ${renderSection({
        title: 'Interface Directives',
        subtitle: 'Control how DRAM behaves in the desktop shell.',
        content: uxContent
    })}
        </div>
    `;
}




