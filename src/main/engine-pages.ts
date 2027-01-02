/** The web servers of engines that DRAM's page may show and talk to. Each engine says its own address. */
import { backendRegistry } from './engine/backends/backend-registry.js';

/** Stands in `index.html` for those addresses. */
const PLACE = 'ENGINE_PAGES';

/** For example `http://127.0.0.1:1234`. */
export const engineOrigins = (): string[] => [...new Set(backendRegistry.getRegisteredEngines().flatMap((engine) => engine.getCanvas?.().origin ?? []))];

/** As a part of a content security policy: the pages, and the socket of the same server. */
export const toSources = (origins: string[]): string => origins.flatMap((origin) => [origin, origin.replace(/^http/, 'ws')]).join(' ');

export const fillPolicy = (html: string, origins: string[]): string => html.replaceAll(PLACE, toSources(origins));
