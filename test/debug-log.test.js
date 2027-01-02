/** DRAM's own log: no keys or numbers in it, it does not grow for ever, and it has the faults of the page. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { logLine, putAside } = await import('../runtime/main/log-file.js');
const { reportPage } = await import('../runtime/main/page-log.js');

test('phone numbers, colours and keys are not written whole', () => {
    const line = logLine(['\u001b[35m[whatsapp]\u001b[0m linked +447700900123', { apiKey: 'sk-secret-value-123456' }], new Date(0));
    assert.equal(line.includes('\u001b'), false);
    assert.match(line, /linked \+\.\.\.123/);
    assert.equal(line.includes('sk-secret-value'), false);
});

test('a large log is put aside with its words, and a small one stays', (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'dram-log-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const log = path.join(dir, 'dram-debug.log');
    putAside(log, 5);
    writeFileSync(log, '12345');
    putAside(log, 5);
    assert.deepEqual(readdirSync(dir), ['dram-debug.log']);
    putAside(log, 4);
    assert.deepEqual(readdirSync(dir), ['dram-debug.old.log']);
    assert.equal(readFileSync(path.join(dir, 'dram-debug.old.log'), 'utf8'), '12345');
});

test('errors of the page are reported, but not its other words, and not for ever', () => {
    const page = new EventEmitter();
    const lines = [];
    reportPage(page, (...args) => lines.push(args.join(' ')));
    page.emit('console-message', { level: 'info', message: 'all well', sourceId: 'dram://app/a.js', lineNumber: 1 });
    page.emit('console-message', { level: 'error', message: 'it broke', sourceId: 'dram://app/x/a.js', lineNumber: 7 });
    assert.deepEqual(lines, ['[Page] it broke (a.js:7)']);
    for (let i = 0; i < 500; i++) page.emit('console-message', { level: 'error', message: 'again', sourceId: '', lineNumber: 0 });
    assert.equal(lines.length, 200);
    page.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
    assert.match(lines.at(-1), /crashed \(5\)/);
});
