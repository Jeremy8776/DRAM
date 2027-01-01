/** The schedule that an agent keeps, as the main process hands it to the window. */

/** A cron line, or one of the three kinds that an agent may send. */
export type TaskSchedule = string
  | { kind: 'cron'; expr: string; tz?: string }
  | { kind: 'every'; everyMs: number }
  | { kind: 'at'; at: string };

export interface ScheduledTask {
  id: string;
  name: string;
  schedule: TaskSchedule;
  enabled: boolean;
  /** A date as text, or milliseconds. */
  lastRun: string | number | null;
  nextRun: string | number | null;
}

export interface ScheduleReport {
  status: 'ok' | 'unsupported' | 'failed';
  /** The agent's name, or null when none is selected. */
  agent: string | null;
  jobs: ScheduledTask[];
  /** Why it failed. */
  error?: string;
}
