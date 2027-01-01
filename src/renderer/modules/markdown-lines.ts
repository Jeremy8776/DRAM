/**
 * The parts of a message that are made of whole lines: headings, lists, quotes, tables and rules.
 *
 * Invariant: the text is already escaped (markdown.ts), and only tags from this file are added. Each line gets its
 * bold and italic by itself, so that a star in one line cannot reach into the next.
 */
type Inline = (line: string) => string;

const ITEM = /^(\s*)([-*•]|\d{1,9}[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.+)$/;
const QUOTE = /^&gt; ?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const widthOf = (space: string) => space.replace(/\t/g, '    ').length;
const isOrdered = (mark: string) => /\d/.test(mark);

/** One list and the lists inside it. Returns its HTML and the first line after it. */
function renderList(lines: string[], start: number, inline: Inline): [string, number] {
    const [, space, mark] = ITEM.exec(lines[start])!;
    const indent = widthOf(space);
    const ordered = isOrdered(mark);
    const items: string[] = [];
    let at = start;
    while (at < lines.length) {
        const item = ITEM.exec(lines[at]);
        if (item && widthOf(item[1]) > indent + 1) {
            const [inner, next] = renderList(lines, at, inline);
            items[items.length - 1] += inner;
            at = next;
        } else if (item && widthOf(item[1]) >= indent && isOrdered(item[2]) === ordered && !RULE.test(lines[at])) {
            items.push(inline(item[3]));
            at += 1;
        } else if (!item && lines[at].trim() && /^\s{2,}/.test(lines[at])) {
            // The item goes on in this line.
            items[items.length - 1] += `<br>${inline(lines[at].trim())}`;
            at += 1;
        } else if (!lines[at].trim() && isSameList(lines[at + 1], indent, ordered)) {
            at += 1; // An empty line between two items
        } else break;
    }
    const first = ordered ? parseInt(mark, 10) : 1;
    const open = ordered ? `<ol${first === 1 ? '' : ` start="${first}"`}>` : '<ul>';
    return [`${open}${items.map((item) => `<li>${item}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`, at];
}

function isSameList(line: string | undefined, indent: number, ordered: boolean): boolean {
    const item = ITEM.exec(line ?? '');
    return Boolean(item) && widthOf(item![1]) >= indent && (widthOf(item![1]) > indent + 1 || isOrdered(item![2]) === ordered);
}

const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

function renderTable(lines: string[], start: number, inline: Inline): [string, number] {
    const head = cellsOf(lines[start]);
    let at = start + 2;
    let rows = '';
    for (; at < lines.length && lines[at].includes('|'); at += 1) {
        const cells = cellsOf(lines[at]);
        rows += `<tr>${head.map((_, column) => `<td>${inline(cells[column] ?? '')}</td>`).join('')}</tr>`;
    }
    const names = head.map((cell) => `<th>${inline(cell)}</th>`).join('');
    return [`<div class="table-scroll"><table><thead><tr>${names}</tr></thead><tbody>${rows}</tbody></table></div>`, at];
}

const isTable = (lines: string[], at: number) => lines[at].includes('|') && TABLE_LINE.test(lines[at + 1] ?? '')
    && cellsOf(lines[at]).length === cellsOf(lines[at + 1]).length;

/** `isWide` says that a line is a finished piece with room of its own, such as a code block. */
export function renderLines(text: string, inline: Inline, isWide: (line: string) => boolean): string {
    const lines = text.split('\n');
    let html = '';
    /** Lines since the last block. They keep their line breaks. */
    let plain: string[] = [];
    // A block has its own room above and below, so empty lines beside it would only make a hole.
    const afterBlock = () => plain.join('<br>').replace(html ? /^(?:<br>)+/ : '', '');
    const block = (piece: string) => {
        html += afterBlock().replace(/(?:<br>)+$/, '') + piece;
        plain = [];
    };

    for (let at = 0; at < lines.length;) {
        const line = lines[at];
        const heading = HEADING.exec(line);
        if (isWide(line)) block(line.trim());
        else if (heading) block(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
        else if (RULE.test(line)) block('<hr>');
        else if (isTable(lines, at)) {
            const [table, next] = renderTable(lines, at, inline);
            block(table);
            at = next;
            continue;
        } else if (ITEM.test(line)) {
            const [list, next] = renderList(lines, at, inline);
            block(list);
            at = next;
            continue;
        } else if (QUOTE.test(line)) {
            const quote: string[] = [];
            for (; at < lines.length && QUOTE.test(lines[at]); at += 1) quote.push(inline(QUOTE.exec(lines[at])![1]));
            block(`<blockquote>${quote.join('<br>')}</blockquote>`);
            continue;
        } else plain.push(inline(line));
        at += 1;
    }
    return html + afterBlock();
}
