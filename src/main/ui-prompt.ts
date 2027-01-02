/**
 * Asks the user a question in DRAM's own window and waits for the answer. A question with a `sessionKey` is
 * shown in that chat, and any other one in a dialog.
 *
 * Invariants:
 * - Each chat shows one question at a time, and so does the dialog. None of them waits for another.
 * - Every question settles: it is answered, or it rejects when it is withdrawn or times out. Only a
 *   question without a `signal` has a time limit. The owner of a signal withdraws its own.
 */
import { randomUUID } from 'crypto';
import { KeyedQueue } from './keyed-queue.js';

const UI_PROMPT_TIMEOUT_MS = 5 * 60 * 1000;

export interface UiAnswer {
    value?: any;
    cancelled: boolean;
    confirmed: boolean;
}

const waiting = new Map<string, { resolve(answer: UiAnswer): void; reject(err: Error): void }>();
const queue = new KeyedQueue();

function show(windowManager: any, payload: any, signal?: AbortSignal): Promise<UiAnswer> {
    const mainWindow = windowManager?.getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) return Promise.reject(new Error('UI not available'));

    const requestId = randomUUID();
    return new Promise<UiAnswer>((resolve, reject) => {
        const withdraw = (reason: string) => {
            windowManager.sendToRenderer('ui:prompt', { requestId, kind: 'withdraw' });
            settle(() => reject(new Error(reason)));
        };
        const onAbort = () => withdraw('UI prompt withdrawn');
        const timer = signal ? undefined : setTimeout(() => withdraw('UI prompt timed out'), UI_PROMPT_TIMEOUT_MS);
        const settle = (finish: () => void) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            waiting.delete(requestId);
            finish();
        };
        waiting.set(requestId, {
            resolve: (answer) => settle(() => resolve(answer)),
            reject: (err) => settle(() => reject(err))
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        windowManager.sendToRenderer('ui:prompt', { ...payload, requestId });
    });
}

export function requestUiPrompt(windowManager: any, payload: any, signal?: AbortSignal): Promise<UiAnswer> {
    return queue.run(String(payload?.sessionKey ?? ''), () => show(windowManager, payload, signal), signal)
        .catch((err) => { throw signal?.aborted ? new Error('UI prompt withdrawn') : err; });
}

/** Takes the interface's answer. Returns false when nobody is waiting for it any more. */
export function answerUiPrompt(payload: any): boolean {
    const entry = waiting.get(payload?.requestId);
    if (!entry) return false;
    if (payload.error) entry.reject(new Error(String(payload.error)));
    else entry.resolve({ value: payload.value, cancelled: Boolean(payload.cancelled), confirmed: Boolean(payload.confirmed) });
    return true;
}
