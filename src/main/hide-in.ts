/** Takes values that nobody may see out of everything in a message, whatever its shape. The names of fields stay. */
export function hideIn<T>(value: T, hide: (text: string) => string): T {
  if (typeof value === 'string') return hide(value) as T;
  if (Array.isArray(value)) return value.map((each) => hideIn(each, hide)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, hideIn(each, hide)])) as T;
  return value;
}
