/**
 * Runs tasks with the same key one after another, and tasks with different keys side by side.
 *
 * Invariants:
 * - A task that fails does not stop the ones behind it.
 * - A task whose `signal` aborts rejects at once. It never starts if it was still waiting for its turn.
 */
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const turn = (this.tails.get(key) ?? Promise.resolve()).then(() => {
      signal?.throwIfAborted();
      return task();
    });
    const tail = turn.catch(() => undefined).then(() => { if (this.tails.get(key) === tail) this.tails.delete(key); });
    this.tails.set(key, tail);
    if (!signal) return turn;
    return new Promise<T>((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      signal.addEventListener('abort', stop, { once: true });
      turn.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
  }
}
