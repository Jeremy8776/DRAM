/** Resolves imports as the app's own `dram://app` address does: `resources/` code finds the built interface. */
export async function resolve(specifier, context, next) {
    const isInterface = specifier.startsWith('../../../modules/') && context.parentURL?.includes('/resources/renderer/modules/');
    return next(isInterface ? new URL(`../../runtime/renderer/modules/${specifier.slice('../../../modules/'.length)}`, import.meta.url).href : specifier, context);
}
