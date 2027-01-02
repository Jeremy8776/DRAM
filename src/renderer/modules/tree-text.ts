/** Words for the tree of chats (components/tree-panel.ts). Pure. */
import type { TreeChat, TreeTurn } from '../../shared/types/handover.js';

const CAME = { continue: 'Handed over', fresh: 'Fresh eyes', review: 'Review', branch: 'Branch' };

/** What stands under the name of a chat. */
export const aboutChat = ({ kind, agentName, isInCopy, isUnreadable }: TreeChat): string =>
    [kind && CAME[kind], agentName ?? '', isInCopy ? 'separate copy' : '', isUnreadable ? 'cannot be read' : ''].filter(Boolean).join(' · ');

export function aboutTurn({ words, images }: TreeTurn, isFirst: boolean, cameFrom: TreeChat['kind']): string {
    if (words) return words;
    if (images > 0) return images === 1 ? 'An image' : `${images} images`;
    // The first message of a chat with another agent is what DRAM told it.
    return isFirst && cameFrom ? 'What this agent was told' : 'No words';
}

export function countChats({ branches }: TreeChat): number {
    return 1 + branches.reduce((sum, each) => sum + countChats(each), 0);
}

export const treeStatus = (root: TreeChat, isStartGone: boolean): string => {
    const count = countChats(root);
    const about = count === 1 ? 'Nothing came from this chat yet. Press Branch at any point to go on from there.' : `${count} chats, in the order they came from each other.`;
    return isStartGone ? `${about} The chat before the first one was deleted.` : about;
};
