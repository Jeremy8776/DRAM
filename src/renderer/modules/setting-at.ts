/** A setting in the answer of `storage.getAll()`, by its key: saved under the whole key, or inside an object for each part. */
export function settingAt(all: Record<string, any>, key: string): any {
    if (all?.[key] !== undefined) return all[key];
    return key.split('.').reduce<any>((value, part) => value?.[part], all);
}
