/** Resolves imports as the app's own `dram://app` address does: `resources/` code finds the built interface. */
export async function resolve(specifier, context, next) {
    const [, path] = (context.parentURL?.includes('/resources/renderer/modules/') && /^\.\.\/\.\.\/\.\.\/((?:modules|components)\/.+)/.exec(specifier)) || [];
    return next(path ? new URL(`../../runtime/renderer/${path}`, import.meta.url).href : specifier, context);
}
