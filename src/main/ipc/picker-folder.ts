/**
 * Opens a file picker where the user last chose something.
 * Since version 43, Electron opens it in Downloads unless it is given a folder. Before that, Windows
 * and macOS remembered the last one.
 */
import path from 'path';

const KEY = 'window.pickerFolder';

interface PickerResult { canceled: boolean; filePaths: string[] }
interface Storage { get(key: string): Promise<any>; set(key: string, value: any): Promise<any> }

/** A folder that the caller names comes first. A failure to read or save the last one never stops the picker. */
export async function pickFromLastFolder(show: (options: any) => Promise<PickerResult>, storage: Storage, options: any): Promise<PickerResult> {
    const defaultPath = options?.defaultPath || await storage.get(KEY).catch(() => null) || undefined;
    const result = await show({ ...options, defaultPath });
    if (!result.canceled && result.filePaths[0]) {
        await storage.set(KEY, path.dirname(result.filePaths[0])).catch((err) => console.warn('[Dialog] Could not save the last folder:', err.message));
    }
    return result;
}
