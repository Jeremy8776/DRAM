/** Notifications outside the window: one per chat, no words of an agent, and the sound that the user chose. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ChatNotices, isChatNews } from '../runtime/main/notify.js';

function setup(sound) {
    const made = [];
    const opened = [];
    const notices = new ChatNotices({
        create: (options) => {
            const notice = { options, isOpen: false, on: (event, listener) => { notice[event] = listener; }, show: () => { notice.isOpen = true; }, close: () => { notice.isOpen = false; } };
            made.push(notice);
            return notice;
        },
        getSound: () => sound,
        onOpen: (id) => opened.push(id),
        debugLog: () => { }
    });
    return { made, opened, notices };
}

test('a newer notification takes the place of the older one in the same chat', () => {
    const { made, notices } = setup();
    notices.show('a', 'Chat A', 'blocked');
    notices.show('b', 'Chat B', 'finished');
    notices.show('a', 'Chat A', 'failed');
    assert.deepEqual(made.map(({ isOpen }) => isOpen), [false, true, true]);
    assert.equal(made[2].options.title, 'Chat A');
    notices.clearAll();
    assert.equal(made.some(({ isOpen }) => isOpen), false);
});

test('a press opens the chat once and takes the notification away', () => {
    const { made, opened, notices } = setup();
    notices.show('a', 'Chat A', 'blocked');
    made[0].click();
    assert.deepEqual(opened, ['a']);
    assert.equal(made[0].isOpen, false);
});

test('it is silent unless the user chose a sound', () => {
    const silent = (sound) => ['blocked', 'failed', 'finished'].map((news) => {
        const { made, notices } = setup(sound);
        notices.show('a', 'Chat A', news);
        return made[0].options.silent;
    });
    for (const sound of [undefined, 'silent', 'nonsense']) assert.deepEqual(silent(sound), [true, true, true]);
    assert.deepEqual(silent('questions'), [false, true, true]);
    assert.deepEqual(silent('all'), [false, false, false]);
});

test('only real news is taken from the interface', () => {
    assert.equal(isChatNews('blocked'), true);
    for (const value of ['idle', 'toString', null, undefined, {}]) assert.equal(isChatNews(value), false);
});
