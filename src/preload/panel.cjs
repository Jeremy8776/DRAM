/**
 * The one way from a panel to DRAM: `window.panel`. It is the only script of DRAM in a panel, and it has no powers of
 * its own. The main process checks each call (src/main/panels/panel-powers.ts).
 */
const { contextBridge, ipcRenderer } = require('electron');

const use = async (what, value) => {
    const { value: answer, problem } = await ipcRenderer.invoke('panel:use', what, value);
    if (problem) throw new Error(problem);
    return answer;
};

contextBridge.exposeInMainWorld('panel', {
    powers: () => use('powers'),
    readChat: () => use('read-chat'),
    onChat: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('panel:chat', handler);
        return () => ipcRenderer.removeListener('panel:chat', handler);
    },
    writeMessage: (text) => use('write-message', text),
    load: () => use('load'),
    save: (value) => use('save', value),
    fetch: (url, options) => use('fetch', { url, options })
});

const SHEET = 'dram/theme.css';
let looks = 0;

ipcRenderer.on('panel:look', () => {
    for (const old of document.querySelectorAll(`link[rel="stylesheet"][href^="${SHEET}"]`)) {
        // The old one stays until the new one is there, so nothing flashes.
        const next = old.cloneNode();
        next.href = `${SHEET}?v=${++looks}`;
        next.addEventListener('load', () => old.remove());
        next.addEventListener('error', () => next.remove());
        old.after(next);
    }
});
