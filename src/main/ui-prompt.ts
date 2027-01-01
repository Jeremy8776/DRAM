/**
 * Asks the user a question in DRAM's own window and waits for the answer.
 *
 * Invariants:
 * - Questions are shown one at a time, because the interface holds a single dialog.
 * - Every question settles: it is answered, or it rejects when it is withdrawn or times out. Only a
 *   question without a `signal` has a time limit. The owner of a signal withdraws its own.
 */
import { randomUUID } from 'crypto';

const UI_PROMPT_TIMEOUT_MS = 5 * 60 * 1000;

export interface UiAnswer {
    value?: any;
    cancelled: boolean;
    confirmed: boolean;
}

const waiting = new Map<string, { resolve(answer: UiAnswer): void; reject(err: Error): void }>();
let lastPrompt: Promise<unknown> = Promise.resolve();

function show(windowManager: any, payload: any, signal?: AbortSignal): Promise<UiAnswer> {
    const mainWindow = windowManager?.getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) return Promise.reject(new Error('UI not available'));
    if (signal?.aborted) return Promise.reject(new Error('UI prompt withdrawn'));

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
    const answer = lastPrompt.then(() => show(windowManager, payload, signal));
    lastPrompt = answer.catch(() => undefined);
    if (!signal) return answer;
    // A withdrawn question must not wait for its turn in the queue.
    const withdrawn = new Promise<never>((_resolve, reject) => {
        const stop = () => reject(new Error('UI prompt withdrawn'));
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
    });
    return Promise.race([answer, withdrawn]);
}

/** Takes the interface's answer. Returns false when nobody is waiting for it any more. */
export function answerUiPrompt(payload: any): boolean {
    const entry = waiting.get(payload?.requestId);
    if (!entry) return false;
    if (payload.error) entry.reject(new Error(String(payload.error)));
    else entry.resolve({ value: payload.value, cancelled: Boolean(payload.cancelled), confirmed: Boolean(payload.confirmed) });
    return true;
}
