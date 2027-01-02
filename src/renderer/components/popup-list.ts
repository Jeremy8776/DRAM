/**
 * A list that opens above the message box. The agent's options and the commands use it.
 *
 * It never takes the focus by itself. Its owner keeps the focus, sends it the keys, and points
 * `aria-activedescendant` at the active row.
 */
export interface PopupRow {
    name: string;
    /** Dim words right after the name. */
    hint?: string;
    description?: string;
    group?: string;
    isSelected?: boolean;
    warning?: string;
}

let made = 0;

function add(parent: HTMLElement, className: string, text = ''): HTMLElement {
    const element = document.createElement('div');
    element.className = className;
    if (text) element.textContent = text;
    parent.appendChild(element);
    return element;
}

export class PopupList {
    readonly element = document.createElement('div');
    active: number;
    private items: HTMLElement[] = [];

    /** `owner` has the focus while the list is open. */
    constructor(label: string, rows: PopupRow[], active: number, private owner: HTMLElement | null, private onChoose: (index: number) => void) {
        const id = `popup-list-${++made}`;
        this.element.className = 'popup-list';
        this.element.id = id;
        this.element.tabIndex = -1;
        this.element.setAttribute('role', 'listbox');
        this.element.setAttribute('aria-label', label);
        // A press must not take the focus away from the owner.
        this.element.addEventListener('mousedown', (event) => event.preventDefault());

        let group = '';
        let parent: HTMLElement = this.element;
        rows.forEach((row, index) => {
            if ((row.group ?? '') !== group) {
                group = row.group ?? '';
                parent = this.element;
                if (group) {
                    parent = add(this.element, 'popup-group');
                    parent.setAttribute('role', 'group');
                    parent.setAttribute('aria-label', group);
                    add(parent, 'popup-heading', group).setAttribute('aria-hidden', 'true');
                }
            }
            this.addRow(parent, row, `${id}-${index}`, index);
        });
        this.active = -1;
        this.activate(Math.max(0, active));
    }

    private addRow(parent: HTMLElement, row: PopupRow, id: string, index: number): void {
        const item = add(parent, `popup-row${row.isSelected ? ' selected' : ''}`);
        item.id = id;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(Boolean(row.isSelected)));
        const title = add(item, 'popup-row-title');
        add(title, 'popup-row-name', row.name);
        if (row.hint) add(title, 'popup-row-hint', row.hint);
        if (row.warning) add(item, 'popup-row-warning', row.warning);
        if (row.description) add(item, 'popup-row-description', row.description);
        item.addEventListener('mousemove', () => this.activate(index, false));
        item.addEventListener('click', () => this.onChoose(index));
        this.items.push(item);
    }

    activate(index: number, isScrolling = true): void {
        if (index === this.active) return;
        this.items[this.active]?.classList.remove('active');
        this.active = index;
        const item = this.items[index];
        item?.classList.add('active');
        (this.owner ?? this.element).setAttribute('aria-activedescendant', item?.id ?? '');
        if (isScrolling) this.showActive();
    }

    /** Call it once after the list is on the page too. */
    showActive(): void {
        this.items[this.active]?.scrollIntoView?.({ block: 'nearest' });
    }

    chooseActive(): void {
        this.onChoose(this.active);
    }

    /** Takes the arrows and Enter. Returns true when it used the key. */
    handleKey(event: KeyboardEvent): boolean {
        if (event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
        const { length } = this.items;
        if (event.key === 'ArrowDown') this.activate((this.active + 1) % length);
        else if (event.key === 'ArrowUp') this.activate((this.active - 1 + length) % length);
        else if (event.key === 'Enter') this.chooseActive();
        else return false;
        event.preventDefault();
        event.stopPropagation();
        return true;
    }

    remove(): void {
        this.owner?.removeAttribute('aria-activedescendant');
        this.element.remove();
    }
}
