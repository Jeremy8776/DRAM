/**
 * DRAM Listeners - API Key Management
 * Handles secure key editing, saving, and gateway token rotation
 */
import { SAVED } from '../../../shared/saved-keys.js';
import { elements } from '../elements.js';
import { syncSecureKeyUI } from '../settings.js';
import { addSystemMessage } from '../utils.js';
import { humanizeError } from '../errors.js';
import { showConfirmDialog, showToast } from '../../components/dialog.js';

const normalizeSecretInput = (rawValue) => {
    const value = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!value) return '';
    if (/^\$\{[A-Z0-9_]+\}$/.test(value)) return value;
    return value.replace(/\s+/g, '');
};

/**
 * Setup API key management listeners
 * These use event delegation on the document for dynamic key fields
 */
export function setupApiKeyListeners() {
    const keyProviderMap = {
        'setting-key-anthropic': 'anthropic',
        'setting-key-openai': 'openai',
        'setting-key-google': 'google',
        'setting-key-groq': 'groq',
        'setting-key-elevenlabs': 'elevenlabs'
    };

    // Secure Key Management - Edit/Save handlers
    document.addEventListener('click', async (e) => {
        // Edit Key button clicked
        if (e.target.classList.contains('btn-edit-key')) {
            const id = e.target.dataset.target;
            const container = document.querySelector(`.key-field-container[data-target="${id}"]`);
            const input = document.getElementById(id);
            const dots = container.querySelector('.key-status-dots');
            const saveBtn = container.querySelector('.btn-save-key');

            e.target.classList.add('hidden');
            saveBtn.classList.remove('hidden');
            dots.classList.add('hidden');
            input.classList.remove('hidden');
            input.readOnly = false;
            input.focus();
        }

        // Save Key button clicked
        if (e.target.classList.contains('btn-save-key')) {
            const id = e.target.dataset.target;
            // Ignore save buttons that are not API-key settings fields.
            // They reuse .btn-save-key for separate flows.
            const keyMap = {
                'setting-key-anthropic': 'settings.apiKeyAnthropic',
                'setting-key-openai': 'settings.apiKeyOpenAI',
                'setting-key-google': 'settings.apiKeyGoogle',
                'setting-key-groq': 'settings.apiKeyGroq',
                'setting-key-elevenlabs': 'settings.apiKeyElevenLabs',
                'setting-key-brave': 'settings.apiKeyBrave',
                'setting-key-perplexity': 'settings.apiKeyPerplexity',
                'setting-key-ollama': 'settings.apiKeyOllama'
            };
            const storageKey = keyMap[id];
            if (!storageKey) {
                return;
            }
            const container = document.querySelector(`.key-field-container[data-target="${id}"]`);
            const input = document.getElementById(id);
            if (!container || !input) {
                return;
            }
            const dots = container.querySelector('.key-status-dots');
            const editBtn = container.querySelector('.btn-edit-key');
            const newValue = normalizeSecretInput(input.value);

            if (newValue) {
                const provider = keyProviderMap[id];
                if (provider) {
                    try {
                        const validation = await window.dram.util.validateApiKey(provider, newValue);
                        if (!validation?.valid) {
                            showToast({ message: 'Invalid API key format', type: 'error' });
                            input.focus();
                            return;
                        }
                    } catch (err) {
                        console.error('API key validation failed:', err);
                        showToast({ message: 'Could not validate API key', type: 'error' });
                        input.focus();
                        return;
                    }
                }

                const writeOk = await window.dram.storage.set(storageKey, newValue);
                if (!writeOk) {
                    showToast({ message: 'Failed to save API key', type: 'error' });
                    input.focus();
                    return;
                }

                // Main says only that there is one.
                if (await window.dram.storage.get(storageKey) !== SAVED) {
                    showToast({ message: 'API key save verification failed', type: 'error' });
                    input.focus();
                    return;
                }
                input.value = '';

                e.target.classList.add('hidden');
                editBtn.classList.remove('hidden');
                editBtn.textContent = 'Change';
                input.readOnly = true;
                input.classList.add('hidden');
                dots.classList.remove('hidden');
                showToast({ message: 'API Key Saved', type: 'success' });

                if (id === 'setting-key-ollama') {
                    try {
                        const { refreshModelsUI } = await import('../settings.js');
                        await refreshModelsUI({ force: true });
                    } catch (err) {
                        console.warn('Failed to refresh models after Ollama key save:', err);
                    }
                }

                // Patch engine config for specific providers
                if (id === 'setting-key-elevenlabs') {
                    await window.dram.gateway.patchConfig({
                        messages: { tts: { elevenlabs: { apiKey: newValue } } }
                    });
                }
            } else {
                // The field is empty at first, so an empty one can also mean that the user changed their mind.
                const isSaved = Boolean(await window.dram.storage.get(storageKey));
                if (isSaved && !await showConfirmDialog({
                    type: 'warning', title: 'Remove this key?', message: 'The field is empty, and DRAM has a key here.',
                    confirmText: 'Remove', cancelText: 'Keep'
                })) {
                    syncSecureKeyUI(id, true);
                    return;
                }
                const cleared = await window.dram.storage.set(storageKey, '');
                if (!cleared) {
                    showToast({ message: 'Failed to remove API key', type: 'error' });
                    return;
                }
                input.readOnly = false;
                input.classList.remove('hidden');
                dots.classList.add('hidden');
                e.target.classList.remove('hidden');
                editBtn.classList.add('hidden');
                showToast({ message: 'API Key Removed', type: 'info' });
            }
        }
    });
}

/**
 * Setup gateway token rotation listener
 * @param {function} on - Event binding helper
 */
export function setupTokenRotationListener(on) {
    on(elements.btnRotateToken, 'click', async () => {
        const confirmed = await showConfirmDialog({
            type: 'warning',
            title: 'Rotate Gateway Token',
            message: 'This will invalidate the current token.',
            detail: 'The application will need to reconnect to the engine. Are you sure?',
            confirmText: 'Rotate Token',
            cancelText: 'Cancel'
        });

        if (confirmed) {
            try {
                // Generate new token
                const array = new Uint8Array(32);
                window.crypto.getRandomValues(array);
                const newToken = Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');

                // Update Engine Config
                await window.dram.gateway.patchConfig({
                    gateway: { auth: { token: newToken } }
                });

                showToast({ message: 'Token rotated successfully', type: 'success' });

                // Trigger connection reset
                addSystemMessage(elements, 'GATEWAY TOKEN ROTATED - RECONNECTING...');

            } catch (err) {
                console.error('Failed to rotate token:', err);
                showToast({ message: humanizeError(err), type: 'error' });
            }
        }
    });
}

/**
 * Setup listener to clear all sensitive credentials
 * @param {function} on - Event binding helper
 */
export function setupClearCredsListener(on) {
    on(elements.btnClearCreds, 'click', async () => {
        const confirmed = await showConfirmDialog({
            type: 'danger',
            title: 'Clear Secure Credentials',
            message: 'Are you sure you want to purge all API keys and Gateway tokens?',
            detail: 'This will remove your Anthropic, OpenAI, Google, Groq, ElevenLabs, Brave, Perplexity, and Ollama keys, as well as your Gateway authentication token.',
            confirmText: 'Clear All',
            cancelText: 'Cancel'
        });

        if (confirmed) {
            try {
                const keys = [
                    'settings.apiKeyAnthropic',
                    'settings.apiKeyOpenAI',
                    'settings.apiKeyGoogle',
                    'settings.apiKeyGroq',
                    'settings.apiKeyElevenLabs',
                    'settings.apiKeyBrave',
                    'settings.apiKeyPerplexity',
                    'settings.apiKeyOllama',
                    'gateway.token',
                    'gateway.password'
                ];

                for (const key of keys) {
                    await window.dram.storage.delete(key);
                }

                // Also purge gateway config in the engine
                await window.dram.gateway.patchConfig({
                    gateway: { auth: { token: '' } }
                });

                showToast({ message: 'All credentials cleared', type: 'success' });

                // Refresh UI for all key fields
                const ids = [
                    'setting-key-anthropic',
                    'setting-key-openai',
                    'setting-key-google',
                    'setting-key-groq',
                    'setting-key-elevenlabs',
                    'setting-key-brave',
                    'setting-key-perplexity',
                    'setting-key-ollama'
                ];
                ids.forEach(id => syncSecureKeyUI(id, ''));

                addSystemMessage(elements, 'SECURE CREDENTIALS PURGED.');
            } catch (err) {
                console.error('Failed to clear credentials:', err);
                showToast({ message: humanizeError(err), type: 'error' });
            }
        }
    });
}

/**
 * Setup Ollama Connection Test Listener
 */
export function setupOllamaTestListener() {
    document.addEventListener('click', async (e) => {
        if (e.target.id === 'btn-test-ollama') {
            const hostInput = document.getElementById('setting-ollama-host');
            const resultsEl = document.getElementById('ollama-test-results');

            if (!hostInput || !resultsEl) return;

            const url = hostInput.value.trim() || 'http://localhost:11434';

            // Show loading state
            resultsEl.textContent = 'Scanning local host...';
            resultsEl.className = 'setting-status-indicator info';
            resultsEl.style.opacity = '1';
            e.target.disabled = true;

            try {
                const result = await window.dram.util.testOllamaConnection(url);

                if (result.ok) {
                    const installedCount = Number(result.installedCount || 0);
                    const compatibleCount = Number(result.compatibleCount || 0);
                    const hasCompatible = compatibleCount > 0;
                    resultsEl.textContent = hasCompatible
                        ? `Connected: ${compatibleCount} compatible model(s) ready (${installedCount} installed)`
                        : 'Connected, but no tool-capable models are currently available';
                    resultsEl.className = `setting-status-indicator ${hasCompatible ? 'success' : 'warning'}`;

                    await window.dram.storage.set('settings.ollamaHost', url);

                    showToast({
                        message: hasCompatible
                            ? `Ollama ready: ${compatibleCount} model(s) available`
                            : 'Ollama reachable, but no compatible models are available',
                        type: hasCompatible ? 'success' : 'warning'
                    });
                    if (result.warning) {
                        showToast({ message: String(result.warning), type: 'warning' });
                    }

                    // Trigger a model UI refresh to populate the local selector
                    const { refreshModelsUI } = await import('../settings.js');
                    await refreshModelsUI({ force: true });

                    const localSelect = document.getElementById('setting-model-local') as HTMLSelectElement | null;
                    if (localSelect) {
                        if (!localSelect.value) {
                            const firstModelOption = Array.from(localSelect.options).find((option) => Boolean(option.value));
                            if (firstModelOption) {
                                localSelect.value = firstModelOption.value;
                            }
                        }

                        if (localSelect.value) {
                            const savedLocal = await window.dram.storage.get('settings.modelLocal');
                            if (!savedLocal) {
                                await window.dram.storage.set('settings.modelLocal', localSelect.value);
                            }
                        }

                        const localModeEnabled = Boolean((document.getElementById('setting-primary-mode-local') as HTMLInputElement | null)?.checked);
                        if (localModeEnabled && localSelect.value) {
                            localSelect.dispatchEvent(new Event('change', { bubbles: true }));
                        }
                    }

                } else {
                    resultsEl.textContent = `Failed: ${result.error || 'Connection refused'}`;
                    resultsEl.className = 'setting-status-indicator error';
                    showToast({ message: 'Ollama connection failed', type: 'error' });
                }
            } catch (err) {
                console.error('Ollama test error:', err);
                resultsEl.textContent = humanizeError(err);
                resultsEl.className = 'setting-status-indicator error';
            } finally {
                e.target.disabled = false;
                setTimeout(() => {
                    resultsEl.style.opacity = '0';
                }, 5000);
            }
        }
    });
}
