/**
 * DRAM Listeners - Gateway
 */
import { state } from '../state.js';
import { elements } from '../elements.js';
import { connect, loadHistory } from '../socket.js';
import { engineIdOf, isOnScreen } from '../chat-engines.js';
import { closeReplies } from '../chat-handler.js';
import { addMessageTo } from '../renderer.js';
import { endTurns } from '../turns.js';
import { updateConnectionUI } from '../connection-ui.js';
import { humanizeError } from '../errors.js';
import { getOnboardingComplete } from '../onboarding-state.js';

let connectionRetries = 0;
let retryTimeoutId = null;
let isShuttingDown = false;
const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY = 1000;
const MAX_RETRY_DELAY = 30000;

/**
 * Calculate exponential backoff delay with jitter
 */
function getRetryDelay() {
    const exponentialDelay = Math.min(INITIAL_RETRY_DELAY * Math.pow(2, connectionRetries), MAX_RETRY_DELAY);
    const jitter = Math.random() * 1000; // Add up to 1s jitter
    return exponentialDelay + jitter;
}

/**
 * Clear any pending retry timeout
 */
export function clearPendingRetries() {
    if (retryTimeoutId) {
        clearTimeout(retryTimeoutId);
        retryTimeoutId = null;
    }
}

/**
 * Shutdown handler - call when app is closing
 */
export function shutdownGatewayListeners() {
    isShuttingDown = true;
    clearPendingRetries();
}

export function resetConnectionRetries() {
    connectionRetries = 0;
}

export function setupGatewayListeners(on) {
    isShuttingDown = false;
    clearPendingRetries();
    connectionRetries = 0;

    const btnLaunch = document.getElementById('btn-launch-gateway');
    on(btnLaunch, 'click', async () => {
        const onboardingComplete = await getOnboardingComplete();
        const wsPath = await window.dram.storage.get('settings.workspacePath');

        if (!onboardingComplete || !wsPath) {
            const { wizardState } = await import('../wizard.js');
            const startStep = wizardState.foundLegacy ? 1 : 2;

            if (typeof window.showDramWizardStep === 'function') {
                window.showDramWizardStep(startStep);
            }
            return;
        }

        if (state.gatewayRunning && !state.connected) {
            updateConnectionUI('connecting');
            connect();
            return;
        }

        updateConnectionUI('launching');
        btnLaunch.disabled = true;

        try {
            const success = await window.dram.gateway.launchGateway();
            if (success) {
                state.gatewayRunning = true;
                connectionRetries = 0;
                updateConnectionUI('connecting');
                setTimeout(() => { connect(); }, 2500);
            } else {
                updateConnectionUI('error', 'Launch failed');
            }
        } catch (e) {
            updateConnectionUI('error', humanizeError(e));
        } finally {
            btnLaunch.disabled = false;
        }
    });

    on(elements.connectionForm, 'submit', (e) => { e.preventDefault(); connect(); });
}

/**
 * No reply can arrive any more, so no chat may go on waiting for one.
 * An engine that knows why it stopped says so just after this, and ends its own turns. So wait a moment.
 */
function reportLostTurns(engineId) {
    setTimeout(() => {
        for (const sessionId of endTurns((id) => !engineId || engineIdOf(id) === engineId)) {
            closeReplies(sessionId);
            addMessageTo(sessionId, 'assistant', '**The connection was lost before this reply was finished.**', { meta: { failed: true } });
        }
        // Work that went on after a turn, or that another app asked for, ends here too.
        for (const { id } of state.sessions) if (!engineId || engineIdOf(id) === engineId) closeReplies(id);
    }, 500);
}

/**
 * Keeps the connection about the chat on screen. Another engine that is already connected answers at once.
 * Nothing connects before the user, or the setting for it, asked for the first connection.
 */
export function followChatOnScreen() {
    let engineId = engineIdOf(state.currentSessionId);
    const follow = () => {
        const next = engineIdOf(state.currentSessionId);
        if (next === engineId) return loadHistory();
        engineId = next;
        clearPendingRetries();
        connectionRetries = 0;
        const isWanted = state.connected || state.connecting || state.isConnectionWanted;
        state.connected = false;
        state.connecting = false;
        if (isWanted) connect();
    };
    window.addEventListener('dram:session:changed', follow);
    window.addEventListener('dram:chat:changed', follow);
}

export function handleConnectionStatus(status, engineId = null) {
    if (isShuttingDown) return;
    if (!isOnScreen(engineId)) {
        // The chats of that engine stop waiting. The chat on screen has another engine, which is fine.
        if (status !== 'connected') reportLostTurns(engineId);
        return;
    }
    state.connecting = false;

    if (status === 'disconnected') {
        import('../usage-data.js').then(m => m.cancelPendingUsageRequests()).catch(() => { });
        state.connected = false;
        reportLostTurns(engineId);
        if (connectionRetries < MAX_RETRIES) {
            connectionRetries++;
            const delay = getRetryDelay();
            console.log(`[Gateway] Disconnected; retrying in ${Math.round(delay)}ms (attempt ${connectionRetries}/${MAX_RETRIES})`);
            updateConnectionUI('connecting');
            clearPendingRetries();
            retryTimeoutId = setTimeout(() => {
                if (!isShuttingDown) {
                    connect();
                }
            }, delay);
        } else {
            updateConnectionUI('disconnected');
        }
    } else if (status === 'error') {
        import('../usage-data.js').then(m => m.cancelPendingUsageRequests()).catch(() => { });
        state.connected = false;
        reportLostTurns(engineId);
        if (connectionRetries < MAX_RETRIES) {
            connectionRetries++;
            const delay = getRetryDelay();
            console.log(`[Gateway] Retrying after error in ${Math.round(delay)}ms (attempt ${connectionRetries}/${MAX_RETRIES})`);
            retryTimeoutId = setTimeout(() => {
                if (!isShuttingDown) {
                    updateConnectionUI('connecting');
                    connect();
                }
            }, delay);
        } else {
            updateConnectionUI('error', 'Connection failed');
        }
    } else if (status === 'connected') {
        connectionRetries = 0;
        state.connected = true;
        updateConnectionUI('connected');
        import('../usage-data.js').then(m => m.loadUsageData()).catch(() => { });
    }
}






