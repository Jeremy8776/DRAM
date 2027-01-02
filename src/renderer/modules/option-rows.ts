/** Decides how an agent's options are laid out: the order, the words, and how many fit in the bar. Pure. */
import { actsUnasked, kindOf } from '../../shared/session-options.js';
import type { SessionOption } from '../../shared/types/session-info.js';

export const UNASKED_WARNING = 'May act without asking you';
/** ACP asks for these beside the model. */
const BESIDE_MODEL = ['model', 'model_config', 'speed'];
/** The value alone says enough for these. Any other option shows its name too. */
const CLEAR_ALONE = ['model', 'mode', 'thought_level'];

export interface OptionRow {
    optionId: string;
    value: string | boolean;
    name: string;
    description: string;
    /** The heading above this row, or empty. */
    group: string;
    isSelected: boolean;
    warning: string;
}

/** The model first, then the agent's own order. Options of one known kind stand together, where the first one was. */
export function orderOptions(options: SessionOption[]): SessionOption[] {
    const placeOf = (option: SessionOption, index: number) => {
        const kind = kindOf(option);
        if (!kind) return index;
        const beside = BESIDE_MODEL.indexOf(kind);
        return beside >= 0 ? beside - BESIDE_MODEL.length : options.findIndex((each) => kindOf(each) === kind);
    };
    return options.map((option, index) => ({ option, place: placeOf(option, index) }))
        .sort((a, b) => a.place - b.place).map(({ option }) => option);
}

/** False when there is nothing else to pick, so a menu would do nothing. */
export const canChange = ({ value, choices }: SessionOption) => typeof value === 'boolean' || choices.some((choice) => choice.value !== value);

export function valueName({ value, choices }: SessionOption): string {
    if (typeof value === 'boolean') return value ? 'on' : 'off';
    return choices.find((choice) => choice.value === value)?.name ?? value;
}

/** What the bar shows for an option. `name` is empty when the value is clear without it. */
export function labelOf(option: SessionOption): { name: string; value: string } {
    return { name: CLEAR_ALONE.includes(kindOf(option) ?? '') ? '' : option.name, value: valueName(option) };
}

/** One row for each value. With several options in one menu, each gets its name as a heading. */
export function rowsOf(options: SessionOption[], isShared = false): OptionRow[] {
    return options.filter(canChange).flatMap((option) => {
        const choices = typeof option.value === 'boolean'
            ? [true, false].map((value) => ({ value, name: value ? 'On' : 'Off', description: value ? option.description : '', group: '' }))
            : option.choices;
        return choices.map(({ value, name, description, group }) => ({
            optionId: option.id, value, name, description,
            group: isShared ? [option.name, group].filter(Boolean).join(': ') : group,
            isSelected: value === option.value,
            warning: actsUnasked(option, value) ? UNASKED_WARNING : ''
        }));
    });
}

/** How many items fit from the left. When not all do, room is kept for the "More" button. */
export function countFitting(widths: number[], gap: number, available: number, moreWidth: number): number {
    const widthOf = (count: number) => widths.slice(0, count).reduce((sum, width) => sum + width + gap, 0);
    if (widthOf(widths.length) - gap <= available) return widths.length;
    let count = widths.length - 1;
    while (count > 0 && widthOf(count) + moreWidth > available) count--;
    return Math.max(0, count);
}
