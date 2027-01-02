/** The end of a chat stays in view when something grows, and a user who reads further up is not moved. */
import assert from 'node:assert/strict';
import test from 'node:test';

let report;
const watched = [];
globalThis.ResizeObserver = class {
    constructor(onChange) { report = (target) => onChange([{ target }]); }
    observe(list) { watched.push(list); }
};

const { isAtEnd, keepEnd, watchSizes } = await import('../runtime/renderer/modules/list-end.js');

const listAt = (scrollTop) => ({ scrollHeight: 1000, clientHeight: 400, scrollTop });

test('a list at its end stays there when a message grows', () => {
    const list = listAt(600);
    keepEnd(list, () => { list.scrollHeight = 1040; });
    assert.equal(list.scrollTop, 1040);
});

test('a list that the user scrolled up is not moved', () => {
    const list = listAt(300);
    keepEnd(list, () => { list.scrollHeight = 1040; });
    assert.equal(list.scrollTop, 300);
});

test('a part of a line from the end counts as the end', () => {
    assert.equal(isAtEnd(listAt(590)), true);
    assert.equal(isAtEnd(listAt(560)), false);
});

test('the change is made without a list too', () => {
    let isMade = false;
    keepEnd(null, () => { isMade = true; });
    assert.equal(isMade, true);
});

/** A list that can be scrolled and gets a new size. */
function screenList(scrollTop) {
    const list = { ...listAt(scrollTop), addEventListener(_name, handler) { list.onScroll = handler; } };
    return list;
}

test('a list that gets lower or narrower keeps its end, unless the user scrolled up', () => {
    const [atEnd, above] = [screenList(600), screenList(600)];
    watchSizes([atEnd, above]);
    assert.deepEqual(watched, [atEnd, above]);
    above.scrollTop = 300;
    for (const list of watched) {
        list.onScroll();
        Object.assign(list, { clientHeight: 250, scrollHeight: 1200 });
        report(list);
    }
    assert.equal(atEnd.scrollTop, 1200);
    assert.equal(above.scrollTop, 300);
});

test('a user who goes back to the end is followed again', () => {
    const list = screenList(300);
    watchSizes([list]);
    list.onScroll();
    list.scrollTop = 600;
    list.onScroll();
    list.scrollHeight = 1100;
    report(list);
    assert.equal(list.scrollTop, 1100);
});
