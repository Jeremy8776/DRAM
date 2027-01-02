/**
 * Where the window opens: as the user left it, or in DRAM's own size the first time.
 *
 * Invariants:
 * - The user can always reach the window. One that was on a screen that is gone opens in the middle of the first screen.
 * - A maximised window is kept as maximised, beside the size that it goes back to.
 */
import type { Rectangle } from 'electron';

export interface WindowPlace {
  /** Without `x` and `y` the system puts the window in the middle. */
  bounds: { width: number; height: number; x?: number; y?: number };
  isMaximized: boolean;
}

/** What the user sees. Windows adds an invisible edge of 8 to three sides, which Electron does not count. */
export const OWN_SIZE = { width: 1480, height: 811 };
export const SMALLEST = { width: 400, height: 300 };
/** What must be on a screen, so that the window can be dragged by its top row. */
const GRIP = { width: 120, height: 40 };
/** A maximised window of an older DRAM began this far outside the screen. */
const OUTSIDE = 8;

const overlap = (from: number, size: number, areaFrom: number, areaSize: number) => Math.min(from + size, areaFrom + areaSize) - Math.max(from, areaFrom);
const canReach = ({ x, y, width }: Rectangle, area: Rectangle) => overlap(x, width, area.x, area.width) >= GRIP.width
  && y >= area.y - OUTSIDE && y + GRIP.height <= area.y + area.height;

function ownSize(area: Rectangle): { width: number; height: number } {
  const fit = (size: number, room: number) => (size <= room ? size : Math.round(room * 0.9));
  return { width: fit(OWN_SIZE.width, area.width), height: fit(OWN_SIZE.height, area.height) };
}

function readBounds(saved: any): Rectangle | null {
  const { x, y, width, height } = saved ?? {};
  if (![x, y, width, height].every(Number.isFinite) || width < SMALLEST.width || height < SMALLEST.height) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/** `areas` are the screens without their task bars, the first screen first. */
export function placeWindow(saved: any, areas: Rectangle[]): WindowPlace {
  const own = ownSize(areas[0]);
  const bounds = readBounds(saved);
  const isMaximized = saved?.isMaximized === true;
  if (!bounds) return { bounds: own, isMaximized };
  const area = areas.find((each) => canReach(bounds, each));
  // Versions before 02/01/2027 kept a maximised window as a very large one.
  if (saved.isMaximized === undefined && area && bounds.width >= area.width && bounds.height >= area.height) return { bounds: own, isMaximized: true };
  const room = area ?? areas[0];
  const size = { width: Math.min(bounds.width, room.width), height: Math.min(bounds.height, room.height) };
  return { bounds: area ? { ...size, x: bounds.x, y: bounds.y } : size, isMaximized };
}
