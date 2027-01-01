/** Says that something happened in a chat that can change its state. It names no chat, because all are looked at again. */
const NAME = 'dram:chat:activity';

export const announceActivity = () => { window.dispatchEvent(new CustomEvent(NAME)); };

export const onActivity = (listener: () => void) => { window.addEventListener(NAME, listener); };
