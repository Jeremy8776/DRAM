/** How the user laid out DRAM: sizes, and the buttons that they do not want to see. Pure. */
export interface Layout {
  /** 1 is the normal size of everything. */
  zoom: number;
  /** How wide the messages can be, in pixels. */
  chatWidth: number;
  /** If the list of chats is shown in a wide window. */
  chatList: boolean;
  /** In pixels. */
  chatListWidth: number;
  /** Of a panel beside the chat, in pixels. Null for the width that suits each one. */
  panelWidth: number | null;
  /** In pixels. Null for DRAM's own, which follows the window. */
  canvasWidth: number | null;
  /** Names of `LAYOUT_PARTS`. A hidden part is still in the list of commands. */
  hide: string[];
}

export const NORMAL_LAYOUT: Layout = { zoom: 1, chatWidth: 850, chatList: true, chatListWidth: 232, panelWidth: null, canvasWidth: null, hide: [] };
export const ZOOM = { min: 0.7, max: 2, step: 0.1 };
export const CHAT_WIDTH = { min: 500, max: 2400 };
export const CHAT_LIST_WIDTH = { min: 180, max: 480 };
export const PANEL_WIDTH = { min: 320, max: 1600 };
/** Its list of files is in it too. */
export const CANVAS_WIDTH = { min: 420, max: 2400 };

/** What can be hidden, and where it is on the page. Settings is not here, because it is the way back. */
export const LAYOUT_PARTS: { id: string; name: string; selector: string }[] = [
  { id: 'usage', name: 'Usage', selector: '#btn-show-usage' },
  { id: 'memory', name: 'One brain', selector: '#btn-show-memory' },
  { id: 'chat-list', name: 'List of chats', selector: '#btn-chat-list' },
  { id: 'saved-chats', name: 'Saved chats', selector: '#btn-saved-chats' },
  { id: 'attach', name: 'Attach', selector: '#btn-attach' },
  { id: 'voice', name: 'Voice', selector: '#btn-voice-toggle' },
  { id: 'canvas', name: 'Canvas', selector: '#btn-canvas-toggle' }
];

function readNumber(value: unknown, name: string, { min, max }: { min: number; max: number }): number {
  if (typeof value !== 'number' || !(value >= min && value <= max)) throw new Error(`"${name}" must be a number from ${min} to ${max}.`);
  return value;
}

/** Reads what the file holds. Throws with what is wrong, in words for the user. */
export function readLayout(value: unknown): Layout {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('The file must be a list of names and values in { }.');
  const wrong = Object.keys(value).find((name) => !Object.hasOwn(NORMAL_LAYOUT, name));
  if (wrong !== undefined) throw new Error(`DRAM does not know "${wrong.slice(0, 40)}". It knows ${Object.keys(NORMAL_LAYOUT).join(', ')}.`);
  const { zoom, chatWidth, chatList, chatListWidth, panelWidth, canvasWidth, hide } = { ...NORMAL_LAYOUT, ...value };
  if (typeof chatList !== 'boolean') throw new Error('"chatList" must be true or false.');
  const ids = LAYOUT_PARTS.map(({ id }) => id);
  if (!Array.isArray(hide) || !hide.every((part) => ids.includes(part))) throw new Error(`"hide" must be a list with some of these: ${ids.map((id) => `"${id}"`).join(', ')}.`);
  return {
    zoom: readNumber(zoom, 'zoom', ZOOM),
    chatWidth: readNumber(chatWidth, 'chatWidth', CHAT_WIDTH),
    chatList,
    chatListWidth: readNumber(chatListWidth, 'chatListWidth', CHAT_LIST_WIDTH),
    panelWidth: panelWidth === null ? null : readNumber(panelWidth, 'panelWidth', PANEL_WIDTH),
    canvasWidth: canvasWidth === null ? null : readNumber(canvasWidth, 'canvasWidth', CANVAS_WIDTH),
    hide: [...new Set(hide)]
  };
}

/** What to write for a change: a value that is DRAM's own anyway goes out of the file. */
export function layoutChange<Name extends keyof Layout>(name: Name, value: Layout[Name]): [Partial<Layout>, string[]] {
  return JSON.stringify(value) === JSON.stringify(NORMAL_LAYOUT[name]) ? [{}, [name]] : [{ [name]: value } as Partial<Layout>, []];
}
