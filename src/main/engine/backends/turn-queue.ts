/**
 * Keeps the turns of each chat in order, one at a time. Shared by every engine that runs its own turns.
 *
 * Invariants:
 * - A turn that fails does not block the turns behind it.
 * - Cancelling a chat drops the turns that wait in it. They still run, and are told to end at once, so
 *   that every message the user sent gets an ending.
 */
interface Lane {
  generation: number;
  tail: Promise<unknown>;
}

export class TurnQueue {
  private lanes = new Map<string, Lane>();
  private open = 0;

  /** True while a turn runs or waits. */
  get isBusy(): boolean {
    return this.open > 0;
  }

  /** Resolves when this turn is over. `isCancelled` turns true when the chat is cancelled. */
  add<T>(sessionKey: string, run: (isCancelled: () => boolean) => Promise<T>): Promise<T> {
    const lane = this.lane(sessionKey);
    const { generation } = lane;
    const turn = lane.tail.then(() => run(() => lane.generation !== generation));
    this.open++;
    lane.tail = turn.catch(() => undefined).then(() => { this.open--; });
    return turn;
  }

  cancel(sessionKey: string): void {
    this.lane(sessionKey).generation++;
  }

  cancelAll(): void {
    for (const lane of this.lanes.values()) lane.generation++;
  }

  private lane(sessionKey: string): Lane {
    let lane = this.lanes.get(sessionKey);
    if (!lane) this.lanes.set(sessionKey, lane = { generation: 0, tail: Promise.resolve() });
    return lane;
  }
}
