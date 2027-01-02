/** Words for how a check goes (components/check-row.ts). Pure. */
import type { CheckResult } from '../../shared/types/checks.js';

/** Empty when there is nothing to show. */
export function checkTitle({ phase, run, runs }: CheckResult): string {
    const tries = runs > 1 ? `, try ${run} of ${runs}` : '';
    switch (phase) {
        case 'running': return `Check running${tries}`;
        case 'sent': return `Check failed${tries}. The agent works on it`;
        case 'passed': return `Check passed${tries}`;
        case 'failed': return `Check failed${tries}`;
        case 'refused': return 'Check not run';
        default: return '';
    }
}

/** One file or folder on each line. */
export const readNames = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);
