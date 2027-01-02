import * as impl from '../../../resources/renderer/modules/canvas.impl.js';
import { initCanvasNotes } from '../components/canvas-notes.js';
import { closeOtherPanels, registerSidePanels } from './side-panels.js';

const COMMAND = 'canvas';

export const canvasState = (impl as any).canvasState;
export const initCanvas = (...args: any[]) => {
    registerSidePanels('canvas', () => [{
        id: COMMAND,
        title: 'Show or hide the canvas',
        group: 'Go to',
        isReady: () => document.querySelector<HTMLButtonElement>('#btn-canvas-toggle')?.disabled === false,
        isOpen: () => isCanvasOpen(),
        open: () => openCanvas(),
        close: () => closeCanvas()
    }]);
    window.addEventListener('dram:canvas:opened', () => closeOtherPanels(COMMAND));
    initCanvasNotes({ isOpen: () => isCanvasOpen(), shown: () => (impl as any).shownInCanvas() });
    return (impl as any).initCanvas(...args);
};
export const toggleCanvas = (...args: any[]) => (impl as any).toggleCanvas(...args);
export const openCanvas = (...args: any[]) => (impl as any).openCanvas(...args);
export const closeCanvas = (...args: any[]) => (impl as any).closeCanvas(...args);
export const reloadCanvas = (...args: any[]) => (impl as any).reloadCanvas(...args);
export const pushToCanvas = (...args: any[]) => (impl as any).pushToCanvas(...args);
export const clearCanvas = (...args: any[]) => (impl as any).clearCanvas(...args);
export const buildCanvasPromptContext = (...args: any[]) => (impl as any).buildCanvasPromptContext(...args);
export const getActiveCanvasContextMeta = (...args: any[]) => (impl as any).getActiveCanvasContextMeta(...args);
export const recordUploadHistory = (...args: any[]) => (impl as any).recordUploadHistory(...args);
export const clearUploadHistoryForSession = (...args: any[]) => (impl as any).clearUploadHistoryForSession(...args);
export const isCanvasOpen = (...args: any[]) => (impl as any).isCanvasOpen(...args);
export const getCanvasState = (...args: any[]) => (impl as any).getCanvasState(...args);
